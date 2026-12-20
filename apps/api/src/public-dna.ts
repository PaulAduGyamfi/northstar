import { createHash, randomBytes } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import { PreviewView } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { decodedSize, isBase64, kindOf, looksLike, uploadName } from "./resume-upload.js";

// The public Career DNA preview (NS-540, ADR-0086): `POST /try/career-dna`, the one public POST.
// A stranger uploads a resume, ticks the consent box, and gets back a `PreviewView` (fixed labels
// and bands only). Nothing is kept: the bytes and the text live only in this request and the
// parse process behind `preview`. The span records the outcome code only; never the file's name,
// its text, the peer's address or a hash of any of them. The endpoint is registered only while
// the switch is on (bin.ts), so off is the same 404 as an unknown route.

export const PUBLIC_DNA_PATH = "/try/career-dna";

// The uploaded file's limit (ADR-0086 item 3), below Paul's own 5 MiB.
export const PREVIEW_MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(PREVIEW_MAX_FILE_BYTES / 3) * 4;
// The body: the base64 file plus a name and the consent flag, with room for the JSON around it.
export const PREVIEW_MAX_BODY_BYTES = MAX_BASE64_CHARS + 16 * 1024;

// Why a preview couldn't be built, each a fixed code that names nothing from the file.
// `off`: the kill switch held the call after the endpoint checked it, the same 404 as off (item 1).
// `paused`: the route's own daily cap is reached (item 2's 503).
export type PreviewRefusal = "unreadable" | "too_long" | "no_evidence" | "busy" | "paused" | "off";

// What the endpoint needs, bound in bin.ts to the parse process and the preview's own gateway.
// Nothing here reads the install's atoms, stories, jobs, profile or card choices (item 7).
export type PublicDnaPorts = {
  // True while the `agent:career-dna-preview` kill switch pauses the preview.
  paused: () => Promise<boolean>;
  // Parses the file in its own capped process (preview-parse.ts), extracts and scores it:
  // a view or a fixed refusal.
  preview: (file: {
    kind: "pdf" | "docx";
    bytes: Uint8Array;
  }) => Promise<
    ({ ok: true; view: PreviewView } | { ok: false; code: PreviewRefusal }) & PreviewMeta
  >;
};

// What the span may also record (item 7): the PDF's page count (null for a DOCX) and the call's
// cost, when the parse or the call got that far. Numbers only, never anything from the file.
export type PreviewMeta = { pages?: number | null; costUsd?: number | null };

const Input = z
  .object({
    fileName: z.string().min(1).max(255),
    contentBase64: z.string().max(MAX_BASE64_CHARS),
    // A missing `consent` fails the schema (400 `bad_file`); `false` answers `no_consent`.
    consent: z.boolean(),
  })
  .strict();
const Output = z.object({ view: PreviewView }).strict();

// The status for each refusal the ports can give (item 2's fixed codes). `no_evidence` (no
// sentence survived the provenance check) reads to the visitor as `unreadable`: either way the
// resume gave nothing that can be shown.
const REFUSAL: Record<PreviewRefusal, { status: 404 | 422 | 429 | 503; error: string }> = {
  unreadable: { status: 422, error: "unreadable" },
  no_evidence: { status: 422, error: "unreadable" },
  too_long: { status: 422, error: "too_long" },
  busy: { status: 429, error: "busy" },
  paused: { status: 503, error: "paused" },
  off: { status: 404, error: "not_found" },
};

// ADR-0086 item 5's limits, counted in memory.
export const PREVIEWS_PER_CLIENT_HOUR = 3;
export const PREVIEWS_IN_FLIGHT = 2;
export const PREVIEWS_PER_UTC_DAY = 200;

// The peer's address as the bucket it counts in: an IPv4 address (an IPv4-mapped IPv6 address
// counts as its IPv4 form), or an IPv6 address's first 64 bits. Anything else is one bucket.
export function clientBucket(address: string): string {
  const bare = address.replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped?.[1] && isIPv4(mapped[1])) return mapped[1];
  if (isIPv4(bare)) return bare;
  if (!isIPv6(bare)) return "unknown";
  return expandIPv6(bare).slice(0, 4).join(":");
}

// An IPv6 address's groups, each four hex digits, with `::` filled in. A dotted IPv4 tail (other
// than the mapped form above) counts as one group, so such an address may bucket wrongly; Node
// never writes a peer address that way, and a wrong bucket is still one bucket.
function expandIPv6(address: string): string[] {
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const missing = Math.max(0, 8 - left.length - right.length);
  const groups = tail === undefined ? left : [...left, ...Array(missing).fill("0"), ...right];
  return groups.map((g) => g.padStart(4, "0"));
}

// Admission before a byte of the body is read (item 2): a release for the end of the request, or
// null over any limit. Every admitted request counts toward its client's hour and the UTC day,
// whatever its answer, so a refused upload can't be retried for free. The client is held only as
// a salted SHA-256, with a salt made here at start-up and never stored or logged.
export function previewAdmission(now: () => number = Date.now) {
  const salt = randomBytes(32);
  let hour = -1;
  let day = -1;
  let today = 0;
  let inFlight = 0;
  const perClient = new Map<string, number>();
  return (peerAddress: string): (() => void) | null => {
    const thisHour = Math.floor(now() / 3_600_000);
    const thisDay = Math.floor(now() / 86_400_000);
    // A new window starts a new count; within a window nothing is cleared. The hour is a clock
    // hour, on purpose: at most 6 from one client across an hour's boundary, still bounded.
    if (thisHour !== hour) {
      hour = thisHour;
      perClient.clear();
    }
    if (thisDay !== day) {
      day = thisDay;
      today = 0;
    }
    if (inFlight >= PREVIEWS_IN_FLIGHT || today >= PREVIEWS_PER_UTC_DAY) return null;
    const key = createHash("sha256").update(salt).update(clientBucket(peerAddress)).digest("hex");
    // The map gains an entry only for an admitted request, so the day's limit is also its size cap:
    // once the day is full every new client is refused, and nothing is cleared before the hour.
    const seen = perClient.get(key);
    if ((seen ?? 0) >= PREVIEWS_PER_CLIENT_HOUR) return null;
    perClient.set(key, (seen ?? 0) + 1);
    today += 1;
    inFlight += 1;
    let released = false;
    return () => {
      // Released once, however many times the server's `finally` runs.
      if (released) return;
      released = true;
      inFlight -= 1;
    };
  };
}

export function publicDnaEndpoints(
  ports: PublicDnaPorts,
  admit: (peerAddress: string) => (() => void) | null = previewAdmission(),
): AnyEndpoint[] {
  const preview = endpoint({
    method: "POST",
    path: PUBLIC_DNA_PATH,
    auth: "public",
    maxBodyBytes: PREVIEW_MAX_BODY_BYTES,
    admit,
    input: Input,
    output: Output,
    handler: async ({ fileName, contentBase64, consent }, { span }) => {
      // Only a fixed outcome code goes on the span (item 7).
      const refuse = (status: 400 | 404 | 422 | 429 | 503, error: string) => {
        span.setAttribute("northstar.preview.outcome", error);
        return { ok: false as const, status, error };
      };
      // Paused by the kill switch is the same 404 as off (item 1), before any check that would tell
      // a visitor the endpoint is live. The 503 `paused` below is the preview gateway's own hold.
      if (await ports.paused()) return refuse(404, "not_found");
      if (consent !== true) return refuse(400, "no_consent");
      // The resume upload's checks, PDF or DOCX only, at 2 MiB (item 3).
      const name = uploadName(fileName);
      const kind = name === null ? null : kindOf(name);
      if (kind !== "pdf" && kind !== "docx") return refuse(400, "bad_file");
      if (!isBase64(contentBase64)) return refuse(400, "bad_file");
      const size = decodedSize(contentBase64);
      if (size === 0 || size > PREVIEW_MAX_FILE_BYTES) return refuse(400, "bad_file");
      const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
      if (!looksLike(kind, bytes)) return refuse(400, "bad_file");
      const result = await ports.preview({ kind, bytes });
      if (typeof result.pages === "number")
        span.setAttribute("northstar.preview.pages", result.pages);
      if (typeof result.costUsd === "number") {
        span.setAttribute("northstar.preview.cost_usd", result.costUsd);
      }
      if (!result.ok) {
        const { status, error } = REFUSAL[result.code];
        return refuse(status, error);
      }
      span.setAttribute("northstar.preview.outcome", "shown");
      return { ok: true, body: { view: result.view } };
    },
  });
  return [preview];
}
