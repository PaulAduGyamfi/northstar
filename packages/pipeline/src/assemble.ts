import {
  type ApplicationPackage,
  type ApplyAts,
  adapterKindOf,
  askedAs,
  type ContactKeyField,
  contactFieldOf,
  contactValue,
  decodeGreenhouseSelection,
  err,
  fieldAnswerId,
  genericChoiceAnswerId,
  greenhouseCheckboxes,
  greenhouseSelectionId,
  type InvalidPackage,
  isDisguisedLabel,
  isExactWording,
  isKnownWording,
  ok,
  type PackageFacts,
  type PackageFile,
  packageSha256,
  parsePackage,
  REUSE_HIGH_CONFIDENCE,
  type Result,
  usableChoiceLabels,
  yesNoOption,
} from "@northstar/domain";
import {
  adaptAnswer,
  answerFactual,
  type ConfirmedMatch,
  confirmCandidates,
  isNegatedQuestion,
  matchQuestion,
  narrativeKindOf,
  type Setting,
  type StoredAnswer,
} from "@northstar/profile";

// Application package assembly (NS-161, APPLY-001), as plain code with no model or I/O: every
// form answer comes from something Paul set or approved (a factual setting, ANS-001, or a banked
// answer, ANS-003), and anything else goes back to him as NeedsHuman, never a guess (ADR-0004).

// One question on the application form, as the ATS describes it.
export type FormQuestion = {
  // The form's own field name: the key in the package's field map.
  fieldName: string;
  label: string;
  required: boolean;
  // Characters, or null for no limit.
  maxLength: number | null;
  // The allowed values of a choice question; null for free text.
  choices: readonly string[] | null;
  multiple?: true;
};

// A banked answer Paul approved (GH-59), by canonical question id.
export type BankEntry = StoredAnswer & { answerId: string; version: number };

export type AssemblyInput = {
  packageId: string;
  applicationId: string;
  ats: ApplyAts;
  postingId: string;
  applyUrl: string;
  // The company name from the job, for a banked answer's {company} slot.
  company: string | null;
  contact: ApplicationPackage["contact"];
  // The tailored resume (validated when stored, NS-146) and an optional cover letter.
  resume: PackageFile;
  coverLetter: PackageFile | null;
  coverLetterRequired: boolean;
  // Files Paul added for the form's other upload fields (#794 item 11), as the package sends them.
  extraFiles?: NonNullable<ApplicationPackage["extraFiles"]>;
  questions: readonly FormQuestion[];
  settings: readonly Setting[];
  bank: ReadonlyMap<string, BankEntry>;
  // The job's fit score (NS-116), or null when it has none.
  fit: number | null;
  formSeenBefore: boolean;
  // This application's own approved answers to questions no catalog question matches (NS-374
  // item 10), by field name, each with the question it was approved for. Optional.
  fieldAnswers?: ReadonlyMap<
    string,
    { question: string; text: string; answerId: string; canonicalId?: string }
  >;
  // Matches the caller confirmed with confirmQuestion before assembly (NS-233), by field name.
  // Optional: without it every question is matched by code alone.
  confirmed?: ReadonlyMap<string, ConfirmedMatch>;
};

// Where an answer came from, so Paul (and the Gate's policy) can trace every value.
export type AnswerSource =
  | { fieldName: string; from: "contact"; field: ContactKeyField }
  | { fieldName: string; from: "setting"; field: string; qualifier: string }
  // Paul approved this answer for this application's question only (NS-374 item 10).
  | { fieldName: string; from: "this_application"; answerId: string }
  | {
      fieldName: string;
      from: "bank";
      answerId: string;
      version: number;
      variant: "long" | "short";
      confidence: number;
      // The label is the canonical question's own wording (see bankSource).
      exactWording: boolean;
      // Every word of the label is known (isKnownWording, NS-277): needed for high confidence.
      knownWording: boolean;
      // Who chose the canonical question (NS-233): code's lexical match, or the model's pick in
      // confirmQuestion. A model's pick is never reuse for the Gate's policy.
      confirmedBy: "rules" | "model";
    };

// Why one question can't be answered without Paul.
export type Unanswered = {
  fieldName: string;
  reason:
    | "no_setting"
    | "no_qualifier"
    | "form_mismatch"
    | "not_matched"
    | "no_bank_answer"
    | "too_long"
    | "missing_slot"
    | "unsafe_company"
    | "not_a_choice"
    // A choice that needs a manual selection, never a drafted answer.
    | "no_choice_answer"
    | "cover_letter";
};

export type Assembled = {
  package: ApplicationPackage;
  sha256: string;
  facts: PackageFacts;
  sources: AnswerSource[];
};
export type NeedsHuman = { kind: "NeedsHuman"; unanswered: Unanswered[] };

// How a reused banked answer counts for the Gate's policy (APPLY-004): one rule in packages/domain
// (`question-reuse.ts`, NS-249), which the Gate applies again to the stored form's label, so the
// producer and the Gate can't count reuse differently.

// The model's pick for this field (NS-233), only where it could be one: code's own match of the
// label left it new, and the chosen question is one the confirm step offers for this label. Any
// other entry is ignored and code's match stands, so a stale map or a mixed-up field name can never
// carry a match the label doesn't earn. A rules entry is never trusted: code matches the label
// itself. Either flag marks a pick as the model's.
function modelPick(
  label: string,
  own: ReturnType<typeof matchQuestion>,
  entry: ConfirmedMatch | undefined,
): ReturnType<typeof matchQuestion> | null {
  const chosen = entry?.match;
  if (entry === undefined || chosen === undefined || chosen.status !== "matched") return null;
  const byModel = entry.by === "model" || chosen.confirmedBy === "model";
  if (!byModel || own.status === "matched") return null;
  const offered = confirmCandidates(label).some((c) => c.id === chosen.canonical.id);
  return offered ? chosen : null;
}

type NarrativeMatch = {
  match: Extract<ReturnType<typeof matchQuestion>, { status: "matched" }>;
  confirmedBy: "rules" | "model";
};

// The narrative canonical question a non-factual label asks, by code's match or the model's
// offered pick, or null (no match, not narrative, or a negated label).
function narrativeMatch(q: FormQuestion, input: AssemblyInput): NarrativeMatch | null {
  const own = matchQuestion(q.label);
  const pick = modelPick(q.label, own, input.confirmed?.get(q.fieldName));
  const match = pick ?? own;
  const confirmedBy = pick === null ? "rules" : "model";
  if (
    match.status !== "matched" ||
    narrativeKindOf(match.canonical.id) === null ||
    // A negated label ("Why would you NOT…") asks the opposite of the banked question, and the
    // matcher drops "not" as filler: never reuse an answer for it (the shared check, NS-244).
    isNegatedQuestion(q.label)
  ) {
    return null;
  }
  return { match, confirmedBy };
}

// A question a drafter may draft an answer to for Paul's approval (NS-281 slice 3c). `question` is
// the canonical question's own wording, never the employer's label: a label that adds its own ask
// ("…and also describe X") can't shape an answer banked under the canonical question, and no
// employer text reaches the model. Every slot reads "the company", "the skill"…, never the
// employer's name, since a banked answer is reused for other companies.
export type DraftableQuestion = {
  fieldName: string;
  options?: string[];
  multiple?: true;
  // For the manual view only. The field is identified so the user can see what stopped the form.
  unavailableReason?: string;
  canonicalId: string;
  confidence: number;
  question: string;
  sourceQuestion?: string;
  maxLength: number | null;
  // An unmatched question asked in the employer's own words (NS-374 item 10): its answer is for
  // this application only, never banked, and `question` is untrusted text from the form.
  thisApplication?: true;
};

export const genericWording = (text: string) => text.replace(/\{([a-z]+)\}/g, "the $1");

// The unanswered questions a drafter may draft for: required free-text questions left at
// `no_bank_answer` whose narrative question code itself matched. Never a model's pick (NS-233: it
// never decides which question Paul's answer is banked under), a choice field, or a disguised label.
// Since NS-374 item 10 also those left `not_matched`, asked in the employer's own words for this
// application only (never banked). A label with a control character is never one: the stored
// question can't hold it.
export function draftableQuestions(
  input: AssemblyInput,
  unanswered: readonly Unanswered[],
  // Also offer `not_matched` questions, for this application only (NS-374 item 10).
  options: { unmatched?: boolean } = {},
): DraftableQuestion[] {
  const waiting = new Set(
    unanswered.filter((u) => u.reason === "no_bank_answer").map((u) => u.fieldName),
  );
  const unmatched = new Set(
    options.unmatched === true
      ? unanswered.filter((u) => u.reason === "not_matched").map((u) => u.fieldName)
      : [],
  );
  const out: DraftableQuestion[] = [];
  // Questions for this application only come after the ones whose answer is banked for reuse, so
  // they never use up a run's or a day's drafts first.
  const forThisApplication: DraftableQuestion[] = [];
  for (const q of input.questions) {
    if (!q.required || q.choices !== null || isDisguisedLabel(q.label)) continue;
    if (unmatched.has(q.fieldName)) {
      // A negated question ("Why would you not…") is never drafted in its own words either: the
      // general filler's own rule (genericDraftable), so the two paths offer the same questions.
      if (isNegatedQuestion(q.label)) continue;
      const question = askedAs(q.label);
      if (question.length === 0 || /\p{Cc}/u.test(question)) continue;
      forThisApplication.push({
        fieldName: q.fieldName,
        canonicalId: fieldAnswerId(q.fieldName, question),
        confidence: 0,
        question,
        maxLength: q.maxLength,
        thisApplication: true,
      });
      continue;
    }
    if (!waiting.has(q.fieldName)) continue;
    const narrative = narrativeMatch(q, input);
    if (narrative === null || narrative.confirmedBy !== "rules") continue;
    out.push({
      fieldName: q.fieldName,
      canonicalId: narrative.match.canonical.id,
      confidence: narrative.match.confidence,
      question: genericWording(narrative.match.canonical.text),
      sourceQuestion: askedAs(q.label),
      maxLength: q.maxLength,
    });
  }
  return [...out, ...forThisApplication];
}

// An application-specific checkbox answer is never drafted from prose or
// picked from a partial match. A stale, reordered or truncated list cannot
// inherit consent from a previous question.
function checkboxId(q: FormQuestion): string | null {
  const question = askedAs(q.label);
  return q.choices &&
    question &&
    q.fieldName.length <= 200 &&
    question === q.label.trim() &&
    !isDisguisedLabel(q.label) &&
    greenhouseCheckboxes(q.fieldName, q.choices)
    ? greenhouseSelectionId(q.fieldName, question, q.choices)
    : null;
}

// Add questions only a person can answer, without sending those labels to a drafter.
export function manualQuestions(
  input: AssemblyInput,
  unanswered: readonly Unanswered[],
): DraftableQuestion[] {
  const drafts = draftableQuestions(input, unanswered, { unmatched: true });
  const byName = new Map(drafts.map((d) => [d.fieldName, d]));
  const missing = new Set(unanswered.map((u) => u.fieldName));
  const result: DraftableQuestion[] = [];
  for (const q of input.questions) {
    if (!q.required || !missing.has(q.fieldName)) continue;
    const draft = byName.get(q.fieldName);
    const question = askedAs(q.label);
    const invalid =
      !question || /\p{Cc}/u.test(question.replace(/[\r\n\t]/g, " ")) || isDisguisedLabel(q.label);
    if (draft && !invalid && q.fieldName.length <= 200) {
      result.push(draft);
      continue;
    }
    if (input.ats === "greenhouse" && q.multiple && q.choices && !invalid) {
      const id = checkboxId(q);
      if (id) {
        result.push({
          fieldName: q.fieldName,
          question,
          canonicalId: id,
          thisApplication: true,
          confidence: 0,
          maxLength: null,
          options: [...q.choices],
          multiple: true,
        });
        continue;
      }
    }
    const unavailableReason = invalid
      ? "label_refused"
      : q.fieldName.length > 200
        ? "unsupported"
        : q.multiple
          ? "multiple"
          : q.choices !== null && !usableChoiceLabels(q.choices)
            ? "ambiguous_choices"
            : undefined;
    result.push({
      fieldName: q.fieldName,
      question,
      canonicalId:
        q.choices === null
          ? fieldAnswerId(q.fieldName, question)
          : genericChoiceAnswerId(q.fieldName, question, q.choices),
      thisApplication: true,
      confidence: 0,
      maxLength: q.maxLength,
      ...(unavailableReason ? { unavailableReason } : q.choices ? { options: [...q.choices] } : {}),
    });
  }
  return result;
}

export { askedAs, fieldAnswerId };

// The answer Paul approved for this application's own question, while the form still asks exactly
// what he approved it for and it fits the field.
function fieldAnswer(q: FormQuestion, input: AssemblyInput): Answer | null {
  const found = input.fieldAnswers?.get(q.fieldName);
  if (found === undefined || found.question !== askedAs(q.label)) return null;
  if (q.choices !== null) {
    if (
      q.multiple ||
      !usableChoiceLabels(q.choices) ||
      found.canonicalId !== genericChoiceAnswerId(q.fieldName, found.question, q.choices) ||
      !q.choices.includes(found.text)
    )
      return null;
    return {
      ok: true,
      value: found.text,
      source: { fieldName: q.fieldName, from: "this_application", answerId: found.answerId },
      freeText: false,
    };
  }
  if (
    found.canonicalId !== undefined &&
    found.canonicalId !== fieldAnswerId(q.fieldName, found.question)
  )
    return null;
  // The same slot filling as a banked answer: Paul may have written {company} (the typed-answer
  // page asks him to), which never goes out as it is, and an answer never cut to fit.
  const adapted = adaptAnswer(
    { shortText: found.text, longText: null },
    { company: input.company, maxLength: q.maxLength },
  );
  if (adapted.status !== "ok") return { ok: false, reason: adapted.status };
  return {
    ok: true,
    value: adapted.text,
    source: { fieldName: q.fieldName, from: "this_application", answerId: found.answerId },
    freeText: true,
  };
}

type Answer =
  | { ok: true; value: string; source: AnswerSource; freeText: boolean }
  | { ok: false; reason: Unanswered["reason"] };

function answer(q: FormQuestion, input: AssemblyInput): Answer {
  // A label with characters that can hide a "not" from the matcher and the negation check
  // ("nоt" with a Cyrillic о) is never answered, from settings or the bank: it may ask the
  // opposite of the question it seems to match. The Gate's own rule (NS-249); the producer has
  // applied it to the bank since NS-272, and to settings since NS-273. A model's pick too.
  if (isDisguisedLabel(q.label)) return { ok: false, reason: "not_matched" };
  const own = fieldAnswer(q, input);
  if (own !== null) return own;
  // The embedded phone selector asks which country the phone belongs to,
  // not a postal address or a work location. Do not offer this for drafting.
  if (input.ats === "greenhouse" && q.fieldName === "country" && q.label === "Phone country")
    return { ok: false, reason: "no_setting" };
  // Greenhouse can repeat a contact detail under a custom question id. Keep the
  // application's tagged email and any answer approved for this exact question.
  if (input.ats === "greenhouse" && q.required && q.choices === null) {
    const field = contactFieldOf(q.label);
    if (field !== null) {
      const value = contactValue(input.contact, field);
      if (value === null || !value.trim()) return { ok: false, reason: "no_setting" };
      if (q.maxLength !== null && value.length > q.maxLength)
        return { ok: false, reason: "too_long" };
      return {
        ok: true,
        value,
        source: { fieldName: q.fieldName, from: "contact", field },
        freeText: false,
      };
    }
  }
  const factual = answerFactual(q.label, input.settings);
  if (factual.status === "answered") {
    if (q.maxLength !== null && factual.answer.length > q.maxLength)
      return { ok: false, reason: "too_long" };
    const { field, qualifier } = factual.setting;
    return {
      ok: true,
      value: factual.answer,
      source: { fieldName: q.fieldName, from: "setting", field, qualifier },
      freeText: false,
    };
  }
  // A factual question whose setting is missing or doesn't fit: never drafted around.
  if (factual.reason !== "not_factual") return { ok: false, reason: factual.reason };
  const narrative = narrativeMatch(q, input);
  if (narrative === null) return { ok: false, reason: "not_matched" };
  const { match, confirmedBy } = narrative;
  const company = input.company ?? "";
  const exactWording = isExactWording(q.label, match.canonical, company);
  const knownWording = isKnownWording(q.label, match.canonical, company);
  const entry = input.bank.get(match.canonical.id);
  if (entry === undefined) return { ok: false, reason: "no_bank_answer" };
  const adapted = adaptAnswer(entry, { company: input.company, maxLength: q.maxLength });
  if (adapted.status !== "ok") return { ok: false, reason: adapted.status };
  return {
    ok: true,
    value: adapted.text,
    source: {
      fieldName: q.fieldName,
      from: "bank",
      answerId: entry.answerId,
      version: entry.version,
      variant: adapted.variant,
      confidence: match.confidence,
      exactWording,
      knownWording,
      confirmedBy,
    },
    freeText: true,
  };
}

// The choice the form offers that equals the answer (case and spacing aside), or null.
function pickChoice(choices: readonly string[], value: string): string | null {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return choices.find((c) => norm(c) === norm(value)) ?? null;
}

// The policy source of one answer (see REUSE_HIGH_CONFIDENCE, packages/domain).
export function bankSource(source: AnswerSource): PackageFacts["answers"][number]["source"] {
  // Factual settings are marked for Paul's review (NS-141), so they never count as reuse; an
  // answer for this application only (NS-374 item 10) is never reuse either.
  if (source.from !== "bank") return "new";
  // The model chose the canonical question (NS-233): a mistaken or injected pick must never skip
  // Paul's review, whatever its confidence or wording.
  if (source.confirmedBy === "model") return "new";
  if (source.exactWording) return "bank_exact";
  // A label with any word the canonical wording, the company or the filler list doesn't hold is
  // never a confident reuse (NS-277): the same rule as the Gate's reuseStrength.
  return source.confidence >= REUSE_HIGH_CONFIDENCE && source.knownWording
    ? "bank_high_confidence"
    : "new";
}

// Distinguish unresolved choices from questions a drafter can answer.
function choiceReason(q: FormQuestion, reason: Unanswered["reason"] | null): Unanswered["reason"] {
  const own = reason ?? "not_matched";
  if (q.choices === null || isDisguisedLabel(q.label)) return own;
  return own === "not_matched" || own === "no_bank_answer" ? "no_choice_answer" : own;
}

const words = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;

export function assemblePackage(
  input: AssemblyInput,
): Result<Assembled, NeedsHuman | InvalidPackage> {
  const unanswered: Unanswered[] = [];
  if (input.coverLetterRequired && input.coverLetter === null) {
    unanswered.push({ fieldName: "cover_letter", reason: "cover_letter" });
  }
  // Two questions with one field name would overwrite each other: refuse the form as given.
  const names = input.questions.map((q) => q.fieldName);
  const duplicates = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (duplicates.length > 0) return err({ kind: "InvalidPackage", fields: duplicates });
  // A Map, so a field named like an Object property ("__proto__") is kept as data.
  const fields = new Map<string, string | string[]>();
  const selectionIds = new Map<string, string>();
  const sources: AnswerSource[] = [];
  const factsAnswers: PackageFacts["answers"] = [];
  // No cover-letter drafting exists yet, so any cover letter is new text Paul must review.
  if (input.coverLetter !== null) factsAnswers.push({ source: "new", freeTextWords: 0 });
  // So is each file Paul added (#794 item 11): never reuse.
  for (const _ of input.extraFiles ?? []) factsAnswers.push({ source: "new", freeTextWords: 0 });
  for (const q of input.questions) {
    if (q.multiple && input.ats === "greenhouse") {
      const own = input.fieldAnswers?.get(q.fieldName);
      const id = checkboxId(q);
      const choices =
        id && own && own.question === askedAs(q.label) && own.canonicalId === id && q.choices
          ? decodeGreenhouseSelection(q.choices, own.text)
          : null;
      if (!choices || !own || !id) {
        if (q.required) unanswered.push({ fieldName: q.fieldName, reason: "no_choice_answer" });
        continue;
      }
      selectionIds.set(q.fieldName, id);
      fields.set(q.fieldName, choices);
      sources.push({ fieldName: q.fieldName, from: "this_application", answerId: own.answerId });
      factsAnswers.push({ source: "new", freeTextWords: 0 });
      continue;
    }
    const found = answer(q, input);
    let value: string | null = null;
    let reason: Unanswered["reason"] | null = found.ok ? null : found.reason;
    if (found.ok) {
      value = q.choices === null ? found.value : pickChoice(q.choices, found.value);
      // A factual Yes or No only: the one choice that starts with that word (NS-388), never a
      // banked answer, and only when no choice equals it. Such a value isn't what answerFactual
      // gives, so it stays `new` even once ADR-0037's `setting` reuse is built.
      if (value === null && q.choices !== null && found.source.from === "setting") {
        const index = yesNoOption(found.value, q.choices);
        value = index === null ? null : (q.choices[index] ?? null);
      }
      if (value === null) reason = "not_a_choice";
    }
    if (!found.ok || value === null) {
      // An optional question stays blank rather than guessed; a required one needs Paul.
      if (q.required) unanswered.push({ fieldName: q.fieldName, reason: choiceReason(q, reason) });
      continue;
    }
    fields.set(q.fieldName, value);
    sources.push(found.source);
    factsAnswers.push({
      source: bankSource(found.source),
      freeTextWords: found.freeText && q.choices === null ? words(value) : 0,
    });
  }
  if (unanswered.length > 0) return err({ kind: "NeedsHuman", unanswered });

  const parsed = parsePackage({
    packageId: input.packageId,
    applicationId: input.applicationId,
    ats: input.ats,
    postingId: input.postingId,
    applyUrl: input.applyUrl,
    contact: input.contact,
    resume: input.resume,
    coverLetter: input.coverLetter,
    // Absent when none, so a package without them hashes as before.
    ...(input.extraFiles && input.extraFiles.length > 0 ? { extraFiles: input.extraFiles } : {}),
    ...(selectionIds.size ? { selectionIds: Object.fromEntries(selectionIds) } : {}),
    fields: Object.fromEntries(fields),
  });
  if (!parsed.ok) return parsed;
  const facts: PackageFacts = {
    fit: input.fit,
    // The same fixed list the Gate derives it from (ADR-0034 item 9); the Gate never takes this one.
    adapter: adapterKindOf(parsed.value.ats),
    formSeenBefore: input.formSeenBefore,
    answers: factsAnswers,
  };
  return ok({ package: parsed.value, sha256: packageSha256(parsed.value), facts, sources });
}
