import { createHash } from "node:crypto";
import { type CardView, cardPageHtml, cardSvg, parseCardView } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The one code that reads a published Career DNA card without a session (NS-525, ADR-0081 items
// 1, 6, 8 and 11): `GET /p/:token` (the page, counted as a view) and `GET /p/:token/card.svg`
// (its image, not counted). Read-only, one stored view by the token's SHA-256. Unknown, revoked,
// off and paused all answer the server's same public 404. Nothing here records the token, its
// hash or the path; the span carries only the route template.

// What it reads, bound to storage by the write path's part (NS-525 part 2).
export type PublicCardPorts = {
  // False while the link's candidate has `share_card` off or `publish` paused, or the hash names
  // no live link.
  serving: (tokenSha256: string) => Promise<boolean>;
  // The live link's stored view for this token hash, or null (unknown or revoked).
  readView: (tokenSha256: string) => Promise<unknown | null>;
  // Adds 1 to the link's view count (ADR-0081 item 8). Best effort: a failure never hides the page.
  countView: (tokenSha256: string) => Promise<void>;
};

// A token as minted (32 random bytes, base64url); anything else is the same 404.
const Token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const Page = z.object({ text: z.string() }).strict();

export const cardTokenSha256 = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

// ADR-0081 item 11's read limits, counted in memory per minute: per presented token (by its hash,
// before any lookup, so a known token counts like an unknown one) and in all. The total is also
// the map's size cap: it is cleared each minute and gains an entry only for an allowed read.
export const READS_PER_TOKEN = 60;
export const READS_IN_ALL = 600;

export function readLimits(now: () => number = Date.now) {
  let windowStart = -1;
  let total = 0;
  const perToken = new Map<string, number>();
  return (tokenSha256: string): boolean => {
    const minute = Math.floor(now() / 60_000);
    if (minute !== windowStart) {
      windowStart = minute;
      total = 0;
      perToken.clear();
    }
    if (total >= READS_IN_ALL) return false;
    const seen = perToken.get(tokenSha256) ?? 0;
    if (seen >= READS_PER_TOKEN) return false;
    total += 1;
    perToken.set(tokenSha256, seen + 1);
    return true;
  };
}

export function publicCardEndpoints(
  ports: PublicCardPorts,
  allow: (tokenSha256: string) => boolean = readLimits(),
): AnyEndpoint[] {
  // The stored view for a presented token, or a refusal: 429 over the limits, else 404.
  async function viewFor(
    token: string,
  ): Promise<{ ok: true; view: CardView; hash: string } | { ok: false; status: 404 | 429 }> {
    const hash = cardTokenSha256(token);
    if (!allow(hash)) return { ok: false, status: 429 };
    if (!(await ports.serving(hash))) return { ok: false, status: 404 };
    // Parsed strictly again: a stored view outside the allow-list is never shown.
    const view = parseCardView(await ports.readView(hash));
    return view === null ? { ok: false, status: 404 } : { ok: true, view, hash };
  }

  const page = endpoint({
    method: "GET",
    path: "/p/:token",
    auth: "public",
    input: Token,
    output: Page,
    handler: async ({ token }, { span }) => {
      const found = await viewFor(token);
      if (!found.ok) return { ok: false, status: found.status, error: "not_found" };
      // Best effort, but never silent: a failed count is a fixed word on the span.
      await ports.countView(found.hash).catch(() => {
        span.setAttribute("northstar.card.view_count", "failed");
      });
      return { ok: true, body: { text: cardPageHtml(found.view) } };
    },
    page: (body) => ({ contentType: "text/html; charset=utf-8", text: body.text }),
  });

  const image = endpoint({
    method: "GET",
    path: "/p/:token/card.svg",
    auth: "public",
    input: Token,
    output: Page,
    handler: async ({ token }) => {
      const found = await viewFor(token);
      if (!found.ok) return { ok: false, status: found.status, error: "not_found" };
      return { ok: true, body: { text: cardSvg(found.view) } };
    },
    page: (body) => ({ contentType: "image/svg+xml", text: body.text }),
  });

  return [page, image];
}
