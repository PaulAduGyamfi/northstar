import { z } from "zod";
import { type FootprintRow, SITE_WORDS } from "./footprint";
import { safeHref } from "./handoffs";

// "Your profile kit" (NS-559, VIS-003): the words for the kit on the footprint page. The API builds
// the kit from the approved summary and the official work history; this file only words it and
// builds the links block from the footprint rows the page already reads. Northstar never posts
// any of it: the candidate pastes it.

export const KIT_TITLE = "Your profile kit";
export const KIT_INTRO =
  "Use the same words on every site, so each profile tells one story. Copy each part and paste it in yourself.";
export const PHOTO_TIP = "Use the same clear photo of your face on every site.";
export const THESIS_HREF = "/settings/thesis";

// Why there is no kit yet, with the page that fixes it.
export const NOT_READY: Record<"none" | "stale", string> = {
  none: "Write your one-line summary first. The kit is built from it.",
  stale: "Your one-line summary no longer matches your resume. Update it to get your kit.",
};

// The sites whose limits the kit checks, by the API's keys. An unknown key is left out.
export const KIT_SITE_NAMES: Record<string, string> = {
  linkedin: "LinkedIn",
  github: "GitHub",
  x: "X",
  bluesky: "Bluesky",
};

export const KitBody = z.discriminatedUnion("ready", [
  z.object({
    ready: z.literal(true),
    headline: z.object({
      text: z.string(),
      fits: z.array(z.object({ site: z.string(), limit: z.number(), fits: z.boolean() })),
    }),
    shortBio: z.string(),
    longBio: z.string(),
  }),
  z.object({ ready: z.literal(false), reason: z.enum(["none", "stale"]) }),
]);
export type Kit = z.infer<typeof KitBody>;

// "Fits on LinkedIn, GitHub and Bluesky." and, for a site it is too long for, "Too long for X (160
// characters). Write a shorter line there." Never a cut-down headline.
export type Fit = { site: string; limit: number; fits: boolean };

export function fitLines(fits: readonly Fit[]): string[] {
  const known = fits.filter((f) => Object.hasOwn(KIT_SITE_NAMES, f.site));
  const names = (list: typeof known) => {
    const words = list.map((f) => KIT_SITE_NAMES[f.site] ?? "");
    return words.length <= 1
      ? (words[0] ?? "")
      : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  };
  const fit = known.filter((f) => f.fits);
  const tooLong = known.filter((f) => !f.fits);
  const lines: string[] = [];
  if (fit.length > 0) lines.push(`Fits on ${names(fit)}.`);
  for (const f of tooLong) {
    lines.push(
      `Too long for ${KIT_SITE_NAMES[f.site]} (${f.limit} characters). Write a shorter line there.`,
    );
  }
  return lines;
}

// One line per site you have a profile on, "Name: link", in the checklist's order. A link that
// isn't https is left out, never shown.
export function linksBlock(rows: readonly FootprintRow[]): string {
  return rows
    .flatMap((r) => {
      const name = Object.hasOwn(SITE_WORDS, r.site) ? SITE_WORDS[r.site]?.name : undefined;
      const href = r.status !== "missing" && r.link !== null ? safeHref(r.link) : null;
      return name === undefined || href === null ? [] : [`${name}: ${href}`];
    })
    .join("\n");
}

export const NO_LINKS = "Add your profile links in the list below, and they show up here.";
export const COPIED = "Copied. Paste it into your profile.";
export const COPY_FAILED = "Couldn't copy. Select the words and copy them yourself.";
