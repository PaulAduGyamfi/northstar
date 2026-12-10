import type { PackageInputs } from "@northstar/db";
import {
  greenhouseSourceOf,
  isCoverLetterLabel,
  isDisguisedLabel,
  isNegatedQuestion,
  isResumeLabel,
} from "@northstar/domain";
import {
  COVER_LETTER_VERSION,
  type CoverLetterDraft,
  type CoverLetterReason,
  type CoverLetterRequest,
  type CoverLetterResult,
  coverLetterText,
  type EvidenceItem,
  type LetterFrame,
  renderCoverLetterPdf,
} from "@northstar/profile";
import { formQuestions } from "./form.js";
import { GENERIC_FORM_ATS, storedPage } from "./generic-form-store.js";
import { genericApplyUrl } from "./generic-source.js";

// A cover letter Northstar drafts when Paul has none of his own (NS-390 slice 3): for one queued
// application whose Greenhouse form (or, since #816, stored general filler page) requires a cover
// letter upload, once. Code decides when; the
// `cover-letter` route drafts only the body from Paul's stories and resume lines; the check
// decides whether it is kept; the frame and the PDF are plain code. The stored letter is sent only
// in a package Paul approves in To approve. Its text never leaves the ports: no event, span or
// error holds it.

export type CoverLetterDrafterPorts = {
  // readPackageInputs for the application.
  inputs: () => Promise<PackageInputs | null>;
  // The job's stored title and requirement lines (readCoverLetterTarget).
  target: () => Promise<{ title: string | null; requirements: string[] } | null>;
  // Paul's approved stories, his resume's imported quotes and his reviewed voice, as answer
  // drafts get them.
  evidence: () => Promise<{ items: EvidenceItem[]; voiceGuide: string; avoid: string[] }>;
  // draftCoverLetter through the gateway (on).
  draft: (request: CoverLetterRequest) => Promise<CoverLetterResult>;
  // saveDraftedCoverLetter: the PDF, the letter and its event, once per application.
  save: (letter: {
    draft: CoverLetterDraft;
    letterText: string;
    evidenceIds: string[];
    promptVersion: string;
    pdf: Uint8Array;
  }) => Promise<{ saved: boolean; sha256: string }>;
};

export type LetterOutcome =
  // Nothing to draft: the form doesn't ask for an upload, Paul has a letter, the application has
  // one already, or the package couldn't go out anyway.
  | { kind: "not_needed" }
  | { kind: "drafted"; saved: boolean }
  // The route or the check stopped it: the package's `cover_letter` stop stays Paul's line.
  | { kind: "needs_human"; reason: CoverLetterReason }
  // A checked letter was drafted but couldn't be rendered or stored: the caller makes it visible,
  // so a failure that keeps coming back never pays for a model call every day unseen.
  | { kind: "save_failed" };

// Whether a drafted letter would be used: the same inputs preparePackage reads, so a letter is
// paid for only when the form requires one, its upload is there, Paul has no letter (his own or a
// drafted one), and the rest of the package can be built.
export function letterWanted(inputs: PackageInputs | null): boolean {
  if (inputs?.application.status !== "queued") return false;
  if (inputs.coverLetterSha256 !== null) return false;
  // A general filler job (career site or Ashby): the page its producer read and kept.
  if (inputs.form?.ats === GENERIC_FORM_ATS) return genericLetterWanted(inputs);
  const source = greenhouseSourceOf(inputs.sources);
  const form = inputs.form?.ats === "greenhouse" ? inputs.form : null;
  if (!source?.postingId || !form || !inputs.contact || !inputs.resume?.pdfSha256) return false;
  const fields = formQuestions(form.questions);
  return fields.coverLetterRequired && fields.coverLetterUpload;
}

// The general filler's own rule (NS-390, #816), the one its map applies (`checkFieldMap`'s label
// check, then `codeKey`): exactly one required upload whose label names a cover letter (never the
// resume: `isCoverLetterLabel` already refuses that; the check mirrors `codeKey`'s order), with no
// negated or disguised label, on a stored page the job's apply URL still names, with Paul's contact
// and the tailored PDF there. Anything else the map would never fill, or the package schema would
// refuse (two letter boxes), so a letter there would be paid for and never sent.
function genericLetterWanted(inputs: PackageInputs): boolean {
  if (inputs.form === null || !inputs.contact || !inputs.resume?.pdfSha256) return false;
  if (genericApplyUrl(inputs.sources) === null) return false;
  const page = storedPage(inputs.form.questions);
  if (page === null) return false;
  const boxes = page.fields.filter(
    (f) =>
      f.kind === "file" &&
      f.required &&
      f.label !== null &&
      !isNegatedQuestion(f.label) &&
      !isDisguisedLabel(f.label) &&
      !isResumeLabel(f.label) &&
      isCoverLetterLabel(f.label),
  );
  return boxes.length === 1;
}

export async function draftLetterForApplication(
  ports: CoverLetterDrafterPorts,
): Promise<LetterOutcome> {
  const inputs = await ports.inputs();
  if (!letterWanted(inputs) || inputs === null || inputs.contact === null) {
    return { kind: "not_needed" };
  }
  const target = await ports.target();
  if (target === null) return { kind: "not_needed" };
  const evidence = await ports.evidence();
  const result = await ports.draft({
    requirements: target.requirements,
    voiceGuide: evidence.voiceGuide,
    avoid: evidence.avoid,
    items: evidence.items,
  });
  // Off reaches here only when the caller bound a drafter that isn't on: nothing to do.
  if (result.kind === "off") return { kind: "not_needed" };
  if (result.kind === "needs_human") return { kind: "needs_human", reason: result.reason };
  // The frame is filled from stored data only; a part that isn't plain short text is left out.
  const frame: LetterFrame = {
    title: target.title,
    company: inputs.companyName,
    firstName: inputs.contact.firstName,
    lastName: inputs.contact.lastName,
  };
  let saved: { saved: boolean };
  // Everything after the paid call: rendering, framing and storing. A failure here is one letter,
  // never a model call every day unseen.
  try {
    const pdf = await renderCoverLetterPdf(result.draft, frame);
    saved = await ports.save({
      draft: result.draft,
      letterText: coverLetterText(result.draft, frame),
      evidenceIds: result.evidence,
      promptVersion: `v${COVER_LETTER_VERSION}`,
      pdf: pdf.bytes,
    });
  } catch {
    return { kind: "save_failed" };
  }
  return { kind: "drafted", saved: saved.saved };
}
