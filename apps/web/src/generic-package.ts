import { z } from "zod";

// An application for any career site (NS-336, ADR-0034): the API's GET /approvals/generic-package
// answer and its words in the Queue. Northstar read the site's own form, so Paul sees each field it
// will fill and with what before he approves. A contact detail or the resume is named, never shown:
// the API never sends their values. Labels are the employer's text, shown as text only.

const Fill = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("contact"),
    field: z.enum(["firstName", "lastName", "email", "phone"]),
  }),
  z.object({ from: z.literal("resume") }),
  z.object({ from: z.literal("value"), value: z.string() }),
]);
export type GenericFillView = z.infer<typeof Fill>;

export const GenericPackageBody = z.object({
  fields: z.array(z.object({ label: z.string().nullable(), required: z.boolean(), fill: Fill })),
  laterPages: z.array(z.object({ fill: Fill, maxUses: z.number() })),
});
export type GenericPackageBody = z.infer<typeof GenericPackageBody>;

const CONTACT_WORDS: Record<"firstName" | "lastName" | "email" | "phone", string> = {
  firstName: "your first name",
  lastName: "your last name",
  email: "your email address",
  phone: "your phone number",
};

// What fills a field, in words.
export function fillWords(fill: GenericFillView): string {
  if (fill.from === "contact") return CONTACT_WORDS[fill.field];
  if (fill.from === "resume") return "your resume";
  return fill.value;
}

export const GENERIC_INTRO =
  "Northstar read this job site's own form. Check what goes in each box before you approve.";

// What Paul reads before he approves: the intro, each first-page field, then what later pages may
// use. Plain text, one line each, in the page's order.
export function genericLines(body: GenericPackageBody): string[] {
  const lines = [GENERIC_INTRO];
  if (body.fields.length === 0) lines.push("It fills nothing on the form's first page.");
  for (const f of body.fields) {
    lines.push(`${f.label ?? "A question with no label"}: ${fillWords(f.fill)}`);
  }
  if (body.laterPages.length > 0) {
    lines.push("If the form has more pages, Northstar may also use:");
    for (const v of body.laterPages) {
      const times = v.maxUses === 1 ? "once" : `up to ${v.maxUses} times`;
      lines.push(`${fillWords(v.fill)} (${times})`);
    }
  }
  return lines;
}
