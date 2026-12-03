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
  host: z.string(),
  account: z.enum(["create", "sign_in"]).nullable(),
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

// The site and any account step, which the card shows without a click (ADR-0034 item 5): the
// site's own host on its own line, whole, and what approving means for it.
export function siteLines(site: { host: string; account: "create" | "sign_in" | null }): string[] {
  const lines = [
    `Job site: ${site.host}`,
    "Northstar read this site's own form. Approving gives the details below to this site.",
  ];
  if (site.account === "create") {
    lines.push("Approving also lets Northstar make an account for you on this site.");
  } else if (site.account === "sign_in") {
    lines.push("Approving also lets Northstar sign in to your account on this site.");
  }
  return lines;
}

// What Paul reads before he approves (ADR-0034 item 5): the site that gets his details on its own
// line and what approving means, any account step, each first-page box in the form's order (the
// site's own label in quotes, so its words never read as Northstar's), then what later pages may use.
export function genericLines(body: GenericPackageBody): string[] {
  const lines = siteLines(body);
  if (body.fields.length === 0) lines.push("It fills nothing on the form's first page.");
  for (const f of body.fields) {
    const label = f.label === null ? "A box with no label" : `"${f.label}"`;
    lines.push(`${label}: ${fillWords(f.fill)}`);
  }
  if (body.laterPages.length > 0) {
    lines.push("May also be used on later pages:");
    for (const v of body.laterPages) {
      const times = v.maxUses === 1 ? "once" : `up to ${v.maxUses} times`;
      lines.push(`${fillWords(v.fill)} (${times})`);
    }
  }
  return lines;
}
