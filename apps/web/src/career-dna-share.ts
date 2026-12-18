import { z } from "zod";
import { BAND_WORDS } from "./career-dna";
import { calendarDay } from "./day-words";

// The Career DNA share card (NS-525, ADR-0081) as the web shows it: To approve's preview of exactly
// the stored view, and the share panel's words. The API parses the view strictly before it sends
// it; this shape only reads it.

const Role = z.object({
  employer: z.string().optional(),
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
});

export const CardViewBody = z.object({
  view: z.object({
    archetype: z.string().nullable(),
    dimensions: z
      .array(
        z.object({
          name: z.string(),
          band: z.enum(["not_enough", "low", "medium", "high"]),
          points: z.number().nullable().optional(),
          evidence: z.number().optional(),
        }),
      )
      .min(1),
    builtOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    roles: z.array(Role).optional(),
    choices: z.object({ employers: z.boolean(), role_years: z.boolean(), figures: z.boolean() }),
    footer: z.string(),
  }),
});
export type CardViewBody = z.infer<typeof CardViewBody>;
type CardView = CardViewBody["view"];

function roleLine(r: z.infer<typeof Role>): string | null {
  const years =
    r.from === undefined && r.to === undefined
      ? null
      : `${r.from ?? "?"} to ${r.to === "now" ? "now" : (r.to ?? "?")}`;
  if (r.employer !== undefined && years !== null) return `${r.employer}, ${years}`;
  return r.employer ?? years;
}

// What the card says, in its order (the public page words a few of these its own way).
export function cardLines(view: CardView): string[] {
  const lines = [view.archetype ?? "Career DNA"];
  for (const d of view.dimensions) {
    const figures =
      d.points === undefined && d.evidence === undefined
        ? ""
        : ` (${d.points ?? "no"} points, ${d.evidence ?? 0} pieces of evidence)`;
    lines.push(`${d.name}: ${BAND_WORDS[d.band]}${figures}`);
  }
  for (const r of view.roles ?? []) {
    const line = roleLine(r);
    if (line !== null) lines.push(line);
  }
  lines.push(`Report from ${calendarDay(view.builtOn)}.`, view.footer);
  return lines;
}

// Said on the card's request in To approve until Paul has looked at it.
export const SHOW_CARD_FIRST =
  "Show the card and read it before you approve it. Anyone with the link will see it.";

// GET /career-dna/share: the live link, an approval ready to publish and a waiting request.
export const ShareStatusBody = z.object({
  live: z.object({ publishedAt: z.string(), views: z.number(), outOfDate: z.boolean() }).nullable(),
  ready: z.object({ decisionId: z.string(), effectiveAt: z.string() }).nullable(),
  waiting: z.object({ requestId: z.string() }).nullable(),
});
export type ShareStatus = z.infer<typeof ShareStatusBody>;

export type ShareChoice = "employers" | "role_years" | "figures";
export const CHOICE_WORDS: readonly { key: ShareChoice; label: string }[] = [
  { key: "employers", label: "Show the companies you worked for" },
  { key: "role_years", label: "Show the years of each job" },
  { key: "figures", label: "Show points and how much evidence backs each strength" },
];

export const SHARE_INTRO =
  "Make a card anyone with its link can see: your strengths in words, and only what you tick below. Your name, contact details and job titles are never on it.";

// Each answer of the share endpoints in words. An unknown code reads as a general refusal.
const CODE_WORDS: Record<string, string> = {
  off: "Sharing your card is off for now, until Northstar has a public web address. Nothing was shared.",
  paused: "Sharing is paused on Status. Resume it there first.",
  no_report: "Northstar needs your Career DNA report before it can make a card.",
  cant_show: "This report can't be shown on a card yet. Try again after your next report.",
  already_waiting: "A card already waits for your OK in To approve.",
  wait: "Your OK is still inside its two-minute undo time. Try again in a moment.",
  not_approved: "This card isn't approved. Ask to share it again.",
  daily_limit: "You've published ten times today. Try again tomorrow.",
  not_found: "That approval wasn't found. Ask to share it again.",
  changed: "Your report changed since you approved it. Ask to share it again.",
};
export const shareCodeWords = (code: unknown): string =>
  (typeof code === "string" ? CODE_WORDS[code] : undefined) ??
  "Northstar couldn't do this right now. Nothing changed. Try again soon.";

export function liveLines(live: NonNullable<ShareStatus["live"]>): string[] {
  const seen = live.views === 1 ? "Seen once." : `Seen ${live.views} times.`;
  const lines = [`Your card is live since ${calendarDay(live.publishedAt)}. ${seen}`];
  if (live.outOfDate)
    lines.push("Your report changed since then. Share it again to update the card.");
  return lines;
}

export const SHARED_ONCE =
  "Your card is live. Copy its link now: Northstar keeps no copy and can't show it again.";
// ADR-0081 item 8: taking the card down can't reach what chat apps already copied.
export const PREVIEWS_STAY =
  "A chat app may keep its own preview of the link. That preview stays there even after you take the card down.";

// Publish's answer: a link to show once, or why there is none. A replay never shows the link
// again (only its hash is stored); one of a card taken down since says so.
export function publishResult(
  linkBase: string,
  reply: unknown,
): { link: string } | { message: string } {
  const r = (reply ?? {}) as { outcome?: unknown; token?: unknown };
  if (
    r.outcome === "published" &&
    typeof r.token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(r.token)
  )
    return { link: `${linkBase}/p/${r.token}` };
  if (r.outcome === "already_revoked")
    return { message: "This card was published and taken down since. Ask to share it again." };
  return {
    message: "Your card is already live. Take it down and share it again for a new link.",
  };
}

// When Publish opens, in the browser's own clock and words ("3:42 PM"), or null when unreadable.
export function publishOpensWords(effectiveAt: string): string | null {
  const at = new Date(effectiveAt);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `You can publish it at ${time}, two minutes after your OK.`;
}

// To approve's preview read: the stored card, or why it can't be shown.
export function previewResult(
  status: number,
  body: unknown,
): { view: CardViewBody["view"] } | { error: string } {
  if (status === 404)
    return { error: "No card is stored for this request. Turn it down to clear it." };
  const parsed = status >= 200 && status < 300 ? CardViewBody.safeParse(body) : null;
  if (!parsed?.success) return { error: "The card couldn't be read. Try again." };
  return { view: parsed.data.view };
}
export const TAKE_DOWN_CONFIRM = "Take the card down? Its link stops working at once.";

export const CARD_PAGE_INTRO =
  "Your Career DNA as a card for a link. It is private until you share it, and each share waits for your OK.";
