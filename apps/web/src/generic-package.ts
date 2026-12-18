import { z } from "zod";

// An application for any career site (NS-336, ADR-0034): the API's GET /approvals/generic-package
// answer and its words in the Queue. Northstar read the site's own form, so Paul sees each field it
// will fill and with what before he approves. A contact detail or the resume is named, never shown:
// the API never sends their values. Labels are the employer's text, shown as text only.

const Fill = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("contact"),
    field: z.enum(["firstName", "lastName", "fullName", "email", "phone"]),
  }),
  z.object({ from: z.literal("resume") }),
  // NS-390: the cover letter, shown by "Show the cover letter" on the card.
  z.object({ from: z.literal("cover_letter") }),
  // A part of Paul's address (NS-391 slice 4b), named only. The parts are `POSTAL_ADDRESS_FIELDS`
  // (packages/domain), as the API's own schema lists them; the web app doesn't import domain.
  z.object({
    from: z.literal("address"),
    field: z.enum([
      "country",
      "addressLine1",
      "addressLine2",
      "city",
      "region",
      "postalCode",
      "county",
    ]),
  }),
  z.object({ from: z.literal("value"), value: z.string() }),
]);
export type GenericFillView = z.infer<typeof Fill>;

export const GenericPackageBody = z.object({
  host: z.string().regex(/^[a-z0-9.-]{1,253}$/),
  account: z.enum(["create", "sign_in"]).nullable(),
  fields: z.array(z.object({ label: z.string().nullable(), required: z.boolean(), fill: Fill })),
  laterPages: z.array(z.object({ fill: Fill, maxUses: z.number() })),
  // An Oracle site's e-signature (NS-391 slice 4b), shown so Paul approves it knowingly.
  oracle: z.object({ signature: z.string().nullable() }).nullable(),
});
export type GenericPackageBody = z.infer<typeof GenericPackageBody>;

const CONTACT_WORDS: Record<"firstName" | "lastName" | "fullName" | "email" | "phone", string> = {
  firstName: "your first name",
  lastName: "your last name",
  fullName: "your full name",
  email: "your email address",
  phone: "your phone number",
};

// A part of Paul's address in words (NS-391 slice 4b): named, as a contact detail is.
const ADDRESS_WORDS: Record<Extract<GenericFillView, { from: "address" }>["field"], string> = {
  country: "your country",
  addressLine1: "your street address",
  addressLine2: "the second line of your street address",
  city: "your city",
  region: "your state",
  postalCode: "your ZIP code",
  county: "your county",
};

// What fills a field, in words.
export function fillWords(fill: GenericFillView): string {
  if (fill.from === "contact") return CONTACT_WORDS[fill.field];
  if (fill.from === "resume") return "your resume";
  if (fill.from === "cover_letter") return "your cover letter";
  if (fill.from === "address") return ADDRESS_WORDS[fill.field];
  return fill.value;
}

// The site and any account step, which the card shows without a click (ADR-0034 item 5): the
// site's own host on its own line, whole, and what approving means for it. An Oracle site's
// e-signature too (NS-391 slice 4c): approving signs with Paul's name, so he reads it before.
export function siteLines(site: {
  host: string | null;
  account: "create" | "sign_in" | null;
  oracle?: GenericPackageBody["oracle"] | undefined;
}): string[] {
  // A site Northstar can't show is never approved here (the API refuses it).
  if (site.host === null) {
    return ["Northstar can't show which job site this goes to, so it can't be approved here."];
  }
  const lines = [
    `Job site: ${site.host}`,
    "Northstar read this site's own form. Approving gives the details below to this site.",
  ];
  // The host is named once, on the line above: a host inside a sentence fails the reading bar.
  // An account step in ADR-0039 item 1's words, so approving covers it knowingly. The password is
  // never shown here: Northstar makes it and keeps it safe, and Paul sees it under Job site accounts.
  if (site.account === "create") {
    lines.push(
      // What the sign-up types (createWorkdaySite): the site's own email address and a password.
      "Northstar will also make an account on this site, with an email address just for it.",
      "It also accepts the site's terms for job seekers.",
      "It makes a password for the account and keeps it safe. You can see it under Job site accounts.",
    );
  } else if (site.account === "sign_in") {
    lines.push("Northstar will also sign in to the account it made for you on this site.");
  }
  lines.push(...signatureLines(site.oracle ?? null));
  return lines;
}

// What Paul reads before he approves (ADR-0034 item 5): the site that gets his details on its own
// line and what approving means, any account step, each first-page box in the form's order (the
// site's own label in quotes, so its words never read as Northstar's), then what later pages may use.
export function genericPreview(body: GenericPackageBody) {
  const intro = siteLines(body);
  if (!body.fields.length) intro.push("It fills nothing on the form's first page.");
  const fields = body.fields.map((f) => ({
    label: f.label === null ? "A box with no label" : `"${f.label}"`,
    value: fillWords(f.fill),
  }));
  const later = body.laterPages.map((v) => {
    const times = v.maxUses === 1 ? "once" : `up to ${v.maxUses} times`;
    return `${fillWords(v.fill)} (${times})`;
  });
  return { intro, fields, later };
}

export function genericLines(body: GenericPackageBody): string[] {
  const { intro, fields, later } = genericPreview(body);
  return [
    ...intro,
    ...fields.map(({ label, value }) => `${label}: ${value}`),
    ...(later.length ? ["May also be used on later pages:", ...later] : []),
  ];
}

// An Oracle site's e-signature in words (NS-391 slice 4b, Paul's decision 2 on #817): the last
// page asks for a typed name that signs the company's statement, and approving lets Northstar type
// it. His name is shown as the Gate made it, as text only. With no name to give whole, the run
// stops before that page and leaves it to him.
export function signatureLines(oracle: GenericPackageBody["oracle"]): string[] {
  if (oracle === null) return [];
  const lines = ["The last page asks you to sign the company's statement with your name."];
  lines.push(
    oracle.signature === null
      ? "Northstar stops before that page, so you sign it yourself."
      : `Approving lets Northstar sign it as: ${oracle.signature}`,
  );
  // What the signature attests (#794's security pass): the statement is the company's, and no
  // recording holds its words, so Paul is told where to read them before he approves.
  if (oracle.signature !== null) {
    lines.push("The statement's words are the company's own. You can read them on its site first.");
  }
  // What else the run fills from what he approved (NS-391 slice 4c): his preferred name from the
  // signature, the phone's country code, and the details he saved on this site before, which pass
  // unchanged. No Oracle confirmation page is recorded yet, so a pressed Submit always ends as a
  // check for Paul: he is told before he approves.
  if (oracle.signature !== null) lines.push("It also gives that name as your preferred name.");
  lines.push(
    // The street goes into the site's own address box, whose suggestions run on the site's
    // script (#794's security pass): as when Paul types it himself, and nothing is picked from them.
    "Northstar types your street into the site's address box.",
    "The site's own address hints may see it, as when you type it yourself.",
    "It picks your phone's country code from your phone number or your country.",
    "Anything you saved on this site before goes with it, unchanged.",
    "Northstar can't add files on this site. It sends the resume the site kept for you, if any.",
    "After it sends the form, Northstar asks you to check on the site that it went through.",
  );
  return lines;
}

// Answers Paul may let later pages use (NS-162 slice 3, ADR-0034 item 6): the API's
// GET /approvals/generic-package/tickable answer. Each is one of his saved answers to a sensitive
// question (such as visa sponsorship) or, since slice 3c, one of his approved written answers in
// full, which a later page gets only when he ticks it here. The question is Northstar's own wording
// and the value his own setting or banked text, both shown as text only.
export const TickableBody = z.object({
  tickable: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        question: z.string(),
        value: z.string(),
        // The SHA-256 of the text shown, sent back with a tick so only that text is taken.
        sha: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .max(50),
});
export type TickableItem = z.infer<typeof TickableBody>["tickable"][number];

export const TICK_INTRO = [
  "Later pages of this form may ask more questions.",
  "Tick any saved answer Northstar may also give there. Each goes once, and only if a page asks.",
];
export const TICK_BUTTON = "Add the ticked answers";
// NS-416: the same tick, then Paul's own approval of the edited application in the same press.
export const TICK_AND_APPROVE_BUTTON = "Add them and approve";
export const TICK_NONE = "Tick at least one answer first.";
// The API's own limit on one tick (POST /approvals/tick-later takes 1 to 20 ids).
export const MAX_TICKS = 20;
export const TICK_TOO_MANY = "Tick 20 answers or fewer at a time.";

// Why a tick can't be sent yet, or null when it can.
export function tickProblem(count: number): string | null {
  if (count === 0) return TICK_NONE;
  if (count > MAX_TICKS) return TICK_TOO_MANY;
  return null;
}

// One tickable answer in words: the question, then Paul's own answer.
export function tickLabel(item: TickableItem): string {
  return `${item.question} Your answer: ${item.value}`;
}

// The request body for POST /approvals/tick-later: each ticked value's id and the SHA-256 of the
// text the page showed, never the text, so the server matches each again against what may be
// ticked now and refuses one whose text changed since.
export function tickBody(requestId: string, ticked: readonly TickableItem[]): string {
  return JSON.stringify({ requestId, ticks: ticked.map((t) => ({ id: t.id, sha: t.sha })) });
}

// What happened to a tick, in words. A tick is an edit: the ticked request is replaced by a new
// one that waits for Paul's OK, as after any edit.
export function tickResultWords(status: number, code: unknown): string {
  if (status === 200) return "Added. The application is waiting for your OK again.";
  if (status === 401) return "You've been signed out. Sign in again to add answers.";
  if (code === "not_pending") return "That application isn't waiting any more, so nothing changed.";
  if (code === "not_found") return "That application is gone. Reload the page.";
  if (code === "invalid_body" || code === "invalid_input") {
    return "Your saved answers changed. Show the answers again and tick them again.";
  }
  if (status >= 500) return "That didn't save. Try again.";
  return "Those answers couldn't be added.";
}
