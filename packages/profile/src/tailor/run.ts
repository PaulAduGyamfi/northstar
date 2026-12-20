import { createHash } from "node:crypto";
import type {
  OfficialPosition,
  SaveTailoredInput,
  TailorInput,
  TailorInputError,
  TailorSummary,
} from "@northstar/db";
import { REWORDED_RESUME_KEY } from "@northstar/domain";
import { checkEmploymentFacts } from "../facts.js";
import { resumeBytesToText } from "../text.js";
import { type DraftedThesis, thesisProblems } from "../thesis-draft.js";
import { applySkillToggles, diffResume, type ResumeDiff } from "./diff.js";
import { type FittedResume, preSendScoreFromPdf, RESUME_MAX_PAGES, tailorToPages } from "./fit.js";
import { preserveLayout } from "./layout.js";
import { meaningChanges } from "./meaning.js";
import { checkModelResume, type ModelTailorResult, unbackedWords } from "./model-tailor.js";
import { pdfPageCount, type RenderedPdf, renderResumePdf } from "./pdf.js";
import { contactLines } from "./render.js";
import { type PreSendScore, preSendScore } from "./score.js";
import { lineText } from "./tailor.js";
import {
  type MasterResume,
  type MasterWork,
  type ResumeContact,
  TailoredResume,
  type TailorJob,
} from "./types.js";
import { type TailorFailure, type TailorValidation, validateTailoredResume } from "./validate.js";

// Tailoring a stored job end to end (NS-146, TLR-001/003/005): plain code, no model. Read the
// master and the job, fit one page, apply Paul's toggles, validate, score on the PDF, diff, store
// (with the PDF, NS-227).

export type TailorRunDeps = {
  readInput: (
    jobId: string,
  ) => Promise<{ ok: true; value: TailorInput } | { ok: false; error: TailorInputError }>;
  save: (
    input: Omit<SaveTailoredInput, "candidateId">,
  ) => Promise<{ version: number; saved: boolean }>;
  // Paul's newest stored independent work (readIndependentWork), or null before he sets any. Its
  // section goes into every tailored resume (NS-231, DX-010).
  readWork?: () => Promise<MasterWork | null>;
  readFacts?: () => Promise<OfficialPosition[]>;
  // Paul's stored contact details (readContact), or null before he sets them. They head every
  // tailored resume (NS-333), so an employer's copy says whose it is.
  readContact?: () => Promise<ResumeContact | null>;
  // The newest approved positioning thesis (NS-231, DX-009).
  readThesis?: () => Promise<DraftedThesis | null>;
  // The model's rewording (NS-187, TLR-001): tailorWithModel, turned on, through the caller's
  // gateway, for the fitted resume's line budget. Absent, the resume is the deterministic one.
  // It answers "capped" when the caller's daily count of rewordings is used up (no call made).
  reword?: (
    master: MasterResume,
    job: TailorJob,
    maxLines: number,
  ) => Promise<ModelTailorResult | "capped">;
  // The newest stored version's resume for the job (readTailoredResumes), or null. A reworded one
  // carries the hash of the deterministic page it came from (`rewordedFrom`): when today's
  // deterministic page is the same, it is checked again and reused, with no model call, so a
  // daily rerun of a stuck application stores nothing new.
  readLatest?: (jobId: string) => Promise<Record<string, unknown> | null>;
  // How long the rewording may take before the deterministic resume goes out instead: well inside
  // the caller's own step limit (the worker's tailor activity has 2 minutes), so a slow call never
  // fails the tailoring. Default REWORD_TIMEOUT_MS.
  rewordTimeoutMs?: number;
  // Records a refused page (NS-403: recordTailorRefused), so a job's older stored version is
  // never sent in its place without a word. Given the page for its hash and the failures' count
  // only: never the failures, which quote resume lines. A throw fails the tailoring, so the
  // refusal is never lost.
  refused?: (r: { profileSourceId: string; page: unknown; failures: number }) => Promise<void>;
  // Paul's stored choices for the job (NS-413: readResumeChoices), or null. Ids of lines an older
  // resume import held, and skills this job no longer adds, do nothing. With any choice in force
  // the model never rewords the page: it is his own lines, shaped by him.
  readChoices?: (jobId: string) => Promise<ResumeChoices | null>;
};

export const REWORD_TIMEOUT_MS = 60_000;

// Paul's choices for one job's resume (NS-413), as stored: atom ids he always keeps or leaves out,
// and the SHA-256 of each added skill's lowercase name he left off (never the name itself).
export type ResumeChoices = {
  keep: readonly string[];
  leaveOut: readonly string[];
  dropSkillSha256: readonly string[];
};

// The hash a left-off skill is stored by: its lowercase name's SHA-256, so "Terraform" and
// "terraform" are one choice.
export function skillSha256(name: string): string {
  return createHash("sha256").update(name.toLowerCase()).digest("hex");
}

// What became of the model's rewording: used, not asked (no `reword` port), or why the
// deterministic resume was kept. Codes only, for the caller's span.
export type RewordOutcome =
  | "used"
  // The newest stored version is this same page's rewording, checked again: no call.
  | "reused"
  // The caller's daily count of rewordings is used up: no call.
  | "capped"
  | "not_asked"
  | "toggles"
  | "off"
  | "refused"
  | "truncated"
  | "invalid_output"
  | "provenance"
  | "shape"
  | "too_long"
  | "invalid"
  | "timed_out"
  | "failed";

export type TailorRun =
  | { kind: "refused"; reason: TailorInputError["kind"] }
  // Only skills the tailor added can be turned off; a skill the master lists stays (TLR-003).
  | { kind: "bad_toggle"; names: string[] }
  // The page failed its own provenance check (ADR-0004): nothing is saved, so no package can send
  // it. The failures say which line and why, for Paul's own command (NS-374 R10).
  | { kind: "invalid"; failures: TailorFailure[] }
  | {
      kind: "tailored";
      master: MasterResume;
      resume: TailoredResume;
      validation: TailorValidation;
      score: PreSendScore;
      diff: ResumeDiff;
      pages: number;
      version: number;
      saved: boolean;
      reword: RewordOutcome;
    };

export async function tailorForJob(
  deps: TailorRunDeps,
  jobId: string,
  requested: readonly string[],
): Promise<TailorRun> {
  // "Terraform,terraform" is one toggle: the event's count must match the stored list.
  const seen = new Set<string>();
  const drop = requested.filter((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const input = await deps.readInput(jobId);
  if (!input.ok) return { kind: "refused", reason: input.error.kind };
  const facts = await deps.readFacts?.();
  const roles = input.value.master.roles;
  const mismatches = facts?.length
    ? checkEmploymentFacts(
        facts,
        roles.map((role) => ({
          source: "resume",
          employer: role.employer,
          title: role.title,
          start: role.startMonth,
          end: role.endMonth,
          current: role.isCurrent,
        })),
      )
    : [];
  const employmentFailures = mismatches.map(({ field }) => ({
    item: "employment",
    problem: `Check the ${field} against the saved employment record.`,
  }));
  // A lone start month on a generated page can read as a one-month job.
  // Never invent current employment or rewrite an uploaded date range.
  if (!input.value.original && roles.some((r) => r.startMonth && !r.isCurrent && !r.endMonth)) {
    employmentFailures.push({
      item: "employment",
      problem: "Add the missing end date or mark the role as current.",
    });
  }
  if (input.value.originalOnly) {
    if (drop.length) return { kind: "bad_toggle", names: drop };
    return saveOriginal(deps, input.value, employmentFailures);
  }
  const work = deps.readWork === undefined ? null : await deps.readWork();
  const contact = deps.readContact === undefined ? null : await deps.readContact();
  const master: MasterResume = { ...input.value.master, independentWork: work, contact };
  const contactBlock = contactLines(master);
  const job: TailorJob = {
    title: input.value.job.title,
    requirements: input.value.job.requirements,
    niceToHaves: input.value.job.niceToHaves,
  };
  const thesis = await deps.readThesis?.();
  const choices = (await deps.readChoices?.(input.value.job.id)) ?? null;
  // Only lines of this import count: a choice made on an older import names no line now.
  const atomIds = new Set(master.atoms.map((a) => a.id));
  const keep = new Set((choices?.keep ?? []).filter((id) => atomIds.has(id)));
  const leaveOut = new Set((choices?.leaveOut ?? []).filter((id) => atomIds.has(id)));
  // A layout-preserving file keeps every original line. These choices
  // select substitutions only, so its deterministic base must stay stable.
  const substitutions = !!input.value.original && !!(keep.size || leaveOut.size);
  const fitted = await fitWithThesis(
    master,
    job,
    thesis ?? null,
    substitutions ? { keep: new Set(), leaveOut: new Set() } : { keep, leaveOut },
  );
  const addedSkills = fitted.resume.skills.filter((s) => s.added);
  const added = new Set(addedSkills.map((s) => s.name.toLowerCase()));
  const bad = drop.filter((name) => !added.has(name.toLowerCase()));
  if (bad.length > 0) return { kind: "bad_toggle", names: bad };
  // A skill Paul left off in the app, matched by its name's hash; one this job no longer adds
  // does nothing.
  const leftOff = new Set(choices?.dropSkillSha256 ?? []);
  for (const skill of addedSkills) {
    if (leftOff.has(skillSha256(skill.name)) && !seen.has(skill.name.toLowerCase())) {
      seen.add(skill.name.toLowerCase());
      drop.push(skill.name);
    }
  }
  const steered = drop.length > 0 || keep.size > 0 || leaveOut.size > 0;
  // Paul's own toggles and choices make a hand-made resume: the model never rewords one
  // (`profile tailor`), so a steered page is always his own lines (never `reworded_resume`).
  const worded =
    deps.reword === undefined
      ? { fitted, outcome: "not_asked" as const }
      : steered
        ? { fitted, outcome: "toggles" as const }
        : await rewordOrReuse(deps, deps.reword, input.value.job.id, master, job, fitted);
  const resume = substitutions
    ? reviewedSubstitutions(
        await deps.readLatest?.(input.value.job.id),
        fitted.resume,
        master,
        leaveOut,
      )
    : applySkillToggles(worded.fitted.resume, [...drop]);
  // Toggles change the page: score what will actually be sent.
  const pdf = drop.length === 0 ? worded.fitted.pdf : await renderResumePdf(resume, master);
  const validation = validateTailoredResume(resume, master, job);
  // A line that cites no atom, a number or name its atoms don't hold, a lost role: never stored,
  // so the application waits for Paul rather than send a claim nothing backs (NS-374 R10).
  if (!validation.ok || employmentFailures.length) {
    const failures = validation.ok ? employmentFailures : validation.failures;
    await deps.refused?.({
      profileSourceId: input.value.profileSourceId,
      page: resume,
      failures: failures.length,
    });
    return { kind: "invalid", failures };
  }
  const original = input.value.original;
  const selected = original
    ? await preserveLayout(original, master, resume).catch(() => null)
    : null;
  // The reviewed scan belongs to the profile. It cannot stand in for
  // independently reparsing the actual file before sending.
  if (original && !selected) {
    await deps.refused?.({
      profileSourceId: input.value.profileSourceId,
      page: resume,
      failures: 1,
    });
    return {
      kind: "invalid",
      failures: [
        {
          item: original.format,
          problem: "Upload a searchable file so Northstar can check it before sending",
        },
      ],
    };
  }
  // A template keeps all of its own lines, skills and sections. Do not report
  // the intermediate one-page selection as the document the employer sees.
  const actual: TailoredResume = selected
    ? {
        summary: [],
        skills: master.skills.map((name) => ({ name, added: false, atomIds: [] })),
        sections: [...new Set(master.atoms.map((a) => a.roleId))].map((roleId) => ({
          roleId,
          lines: master.atoms
            .filter((a) => a.roleId === roleId)
            .map((a) => ({
              atomIds: [a.id],
              text:
                selected.edits.find(
                  (e) => e.before === a.sourceQuote.trim().replace(/^[•▪◦*-]\s+/u, ""),
                )?.after ?? a.sourceQuote,
            })),
        })),
        notClaimed: [],
      }
    : resume;
  // The page that is sent is scored (NS-589): a template's own lines, not the one-page selection.
  const score = selected
    ? preSendScore({
        master,
        job,
        resume: actual,
        rendered: selected.expected,
        reparsed: selected.text,
      })
    : await preSendScoreFromPdf({ master, job, resume, pdf: pdf.bytes });
  // A page that would reach an employer broken (NS-424): never stored either, so no package, by
  // Paul or a rule, can send it. He can change its lines in "Change what goes on it" (NS-413).
  // The one-page budget applies only to generated documents. Reparse the
  // selected document against its expected text, including the substitutions.
  const broken = renderFailures(
    selected ? { bytes: selected.bytes, pages: 0, lost: 0 } : pdf,
    score,
  );
  if (broken.length > 0) {
    await deps.refused?.({
      profileSourceId: input.value.profileSourceId,
      page: resume,
      failures: broken.length,
    });
    return { kind: "invalid", failures: broken };
  }
  const diff = diffResume(master, actual);
  const reworded = selected
    ? selected.edits.length > 0
    : worded.outcome === "used" || worded.outcome === "reused";
  const stored = selected ? { ...actual, layout: reworded ? "edited" : "original" } : actual;
  const { version, saved } = await deps.save({
    jobId: input.value.job.id,
    profileSourceId: input.value.profileSourceId,
    // A reworded page is stamped with its deterministic base, so the next run can reuse it.
    resume: reworded ? { ...stored, [REWORDED_RESUME_KEY]: baseSha256(fitted.resume) } : stored,
    validation,
    score,
    droppedSkills: [...drop],
    // The rewording's outcome as a code, for the save's span (never stored).
    reword: worded.outcome,
    // The flag only when the model's lines went in, so the feed line says so (NS-187).
    summary: {
      ...summarize(actual, validation, score, drop.length),
      ...(reworded ? { reworded: true } : {}),
    },
    // The PDF just scored: the one an application will send (NS-227).
    pdf: selected?.bytes ?? pdf.bytes,
    ...(original ? { format: original.format } : {}),
    // The contact block's hash (NS-333), so a changed name, email or phone stores a new PDF
    // rather than keeping one with the old details. Absent without a contact.
    ...(contactBlock.length === 0
      ? {}
      : {
          contactSha256: createHash("sha256").update(contactBlock.join("\n")).digest("hex"),
        }),
  });
  return {
    kind: "tailored",
    master,
    resume: actual,
    validation,
    score,
    diff,
    pages: selected
      ? original?.format === "pdf"
        ? ((await pdfPageCount(selected.bytes)) ?? 0)
        : 0
      : pdf.pages,
    version,
    saved,
    reword: worded.outcome,
  };
}

// NS-454. The unchanged attachment has no page budget, added skills, or profile edits.
// Its structured view describes the verified subset of the upload, in source order.
async function saveOriginal(
  deps: TailorRunDeps,
  input: TailorInput,
  employmentFailures: TailorFailure[],
): Promise<TailorRun> {
  const { original, originalTextSha256, master, job, profileSourceId } = input;
  if (!original || !originalTextSha256) return { kind: "refused", reason: "NoProfile" };
  const { bytes, format } = original;
  const roles = new Set([...master.roles.map((r) => r.id), ...master.atoms.map((a) => a.roleId)]);
  const resume: TailoredResume = {
    summary: [],
    sections: [...roles].map((roleId) => ({
      roleId,
      lines: master.atoms
        .filter((a) => a.roleId === roleId)
        .map((a) => ({ atomIds: [a.id], text: lineText(a) })),
    })),
    skills: master.skills.map((name) => ({ name, added: false, atomIds: [] })),
    notClaimed: [],
  };
  const invalid = async (failures: TailorFailure[]): Promise<TailorRun> => {
    await deps.refused?.({ profileSourceId, page: resume, failures: failures.length });
    return { kind: "invalid", failures };
  };
  const validation = validateTailoredResume(resume, master, job);
  if (!validation.ok) return invalid(validation.failures);
  if (employmentFailures.length) return invalid(employmentFailures);
  const text = await resumeBytesToText(`resume.${format}`, bytes).catch(() => null);
  if (!text || createHash("sha256").update(text).digest("hex") !== originalTextSha256) {
    return invalid([{ item: format, problem: "could not recover the text of the uploaded file" }]);
  }
  // The digest proves the fresh parse recovered the exact import text, including
  // any sections outside the structured view. Score the whole document.
  const score = preSendScore({ master, job, resume, rendered: text, reparsed: text });
  const broken = renderFailures({ bytes, pages: 0, lost: 0 }, score);
  if (broken.length) return invalid(broken);
  const pages = format === "pdf" ? ((await pdfPageCount(bytes)) ?? 0) : 0;
  const { version, saved } = await deps.save({
    jobId: job.id,
    profileSourceId,
    resume: { ...resume, layout: "original" },
    validation,
    score,
    droppedSkills: [],
    reword: "not_asked",
    summary: summarize(resume, validation, score, 0),
    pdf: bytes,
    format,
  });
  return {
    kind: "tailored",
    master,
    resume,
    validation,
    score,
    diff: diffResume(master, resume),
    pages,
    version,
    saved,
    reword: "not_asked",
  };
}

// What would reach an employer broken in the rendered PDF (NS-424): a character its font can't
// show (printed as "?"), more pages than the budget, or text our own reader can't get back. Counts
// and fixed words only: never a resume line.
export function renderFailures(pdf: RenderedPdf, score: PreSendScore): TailorFailure[] {
  const out: TailorFailure[] = [];
  if (pdf.lost > 0) {
    out.push({
      item: "pdf",
      problem: `${pdf.lost} character${pdf.lost === 1 ? "" : "s"} the PDF's font can't show would print as "?"`,
    });
  }
  if (pdf.pages > RESUME_MAX_PAGES) {
    out.push({
      item: "pdf",
      problem: `it takes ${pdf.pages} pages, over the ${RESUME_MAX_PAGES}-page budget`,
    });
  }
  if (!score.ats.pass) {
    out.push({
      item: "pdf",
      problem: `a reader gets back only ${Math.round(score.ats.recovered * 100)}% of its words${score.ats.missingHeaders.length > 0 ? " or misses a heading" : ""}`,
    });
  }
  return out;
}

// Reuse only the stored edits for this exact base. The browser supplies IDs,
// never replacement text. The regular validation and layout checks still run.
export function reviewedSubstitutions(
  latest: Record<string, unknown> | null | undefined,
  base: TailoredResume,
  master: MasterResume,
  rejected: ReadonlySet<string>,
): TailoredResume {
  const parsed = TailoredResume.safeParse(latest);
  const reusable =
    latest?.layout === "edited" &&
    latest[REWORDED_RESUME_KEY] === baseSha256(base) &&
    parsed.success;
  const atoms = new Map(master.atoms.map((atom) => [atom.id, atom]));
  // The renderer starts from the original file. Supply only the accepted
  // substitutions and preserve the role order for validation.
  return {
    ...base,
    sections: base.sections.map((section) => ({
      roleId: section.roleId,
      lines: reusable
        ? parsed.data.sections
            .filter((s) => s.roleId === section.roleId)
            .flatMap((s) => s.lines)
            .filter((line) => {
              const atom = atoms.get(line.atomIds[0] ?? "");
              return (
                atom &&
                atom.roleId === section.roleId &&
                line.atomIds.length === 1 &&
                !rejected.has(atom.id) &&
                line.text !== atom.sourceQuote
              );
            })
        : [],
    })),
  };
}

// The SHA-256 of a deterministic page (sorted keys), which a reworded version is stamped with.
export function baseSha256(resume: TailoredResume): string {
  return createHash("sha256").update(stableJson(resume)).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// The newest stored rewording of this same deterministic page, checked again, else a new call.
async function rewordOrReuse(
  deps: TailorRunDeps,
  reword: NonNullable<TailorRunDeps["reword"]>,
  jobId: string,
  master: MasterResume,
  job: TailorJob,
  fitted: FittedResume,
): Promise<{ fitted: FittedResume; outcome: RewordOutcome }> {
  const latest = deps.readLatest === undefined ? null : await deps.readLatest(jobId);
  if (latest !== null && latest[REWORDED_RESUME_KEY] === baseSha256(fitted.resume)) {
    const parsed = TailoredResume.safeParse(latest);
    if (parsed.success) {
      // The projects section is the master's own, never stored text: the base hash covers it.
      // The not-claimed notes are code's finding on this same page, never the model's, so they come
      // from the fresh page: a provider job's stored notes are reworded without the posting's
      // lines (NS-537), and would never match.
      const stored: TailoredResume = {
        ...parsed.data,
        notClaimed: fitted.resume.notClaimed,
        ...(fitted.resume.independentWork === undefined
          ? {}
          : { independentWork: fitted.resume.independentWork }),
      };
      const checked = await acceptReworded(stored, master, job, fitted);
      if (checked.outcome === "used") return { ...checked, outcome: "reused" };
    }
  }
  return rewordFitted(reword, master, job, fitted, deps.rewordTimeoutMs ?? REWORD_TIMEOUT_MS);
}

// The model's rewording of the fitted resume, used only when every check holds; otherwise the
// fitted deterministic resume, with why. A call that throws (held back by the switch, breaker or
// spend cap, or no answer) never fails the tailoring: the deterministic resume goes out.
async function rewordFitted(
  reword: NonNullable<TailorRunDeps["reword"]>,
  master: MasterResume,
  job: TailorJob,
  fitted: FittedResume,
  timeoutMs: number,
): Promise<{ fitted: FittedResume; outcome: RewordOutcome }> {
  const keep = (outcome: RewordOutcome) => ({ fitted, outcome });
  // The fitted page's own line budget, so the model rewords exactly the lines that fit.
  const maxLines = fitted.resume.sections.reduce((n, s) => n + s.lines.length, 0);
  let result: ModelTailorResult | "capped" | "timed_out";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    result = await Promise.race([
      reword(master, job, maxLines),
      new Promise<"timed_out">((done) => {
        timer = setTimeout(() => done("timed_out"), timeoutMs);
      }),
    ]);
  } catch {
    return keep("failed");
  } finally {
    clearTimeout(timer);
  }
  if (result === "timed_out" || result === "capped") return keep(result);
  if (result.kind === "deterministic") return keep(result.reason);
  return acceptReworded(result.resume, master, job, fitted);
}

// A reworded page replaces the fitted one only when every check holds again.
async function acceptReworded(
  reworded: TailoredResume,
  master: MasterResume,
  job: TailorJob,
  fitted: FittedResume,
): Promise<{ fitted: FittedResume; outcome: RewordOutcome }> {
  const keep = (outcome: RewordOutcome) => ({ fitted, outcome });
  // The same lines, in the same sections and order, as the page that fitted: never another
  // selection (the model's base is the deterministic tailor at that budget).
  const shape = (r: TailoredResume) =>
    JSON.stringify(r.sections.map((s) => [s.roleId, s.lines.map((l) => l.atomIds)]));
  if (shape(reworded) !== shape(fitted.resume)) return keep("shape");
  // An approved thesis is Paul's own summary: it stays, whatever the model wrote.
  const resume: TailoredResume =
    fitted.resume.summary.length > 0 ? { ...reworded, summary: fitted.resume.summary } : reworded;
  // tailorWithModel ran these already; checked again here, whatever the port returned or the
  // stored row holds (a reused rewording gets every check a fresh one does): the provenance
  // validator, the same skills, notes and lines as the fitted page, no number or name the cited
  // atoms lack, and every word backed. An approved thesis is Paul's own words and its own check's.
  const modelText: TailoredResume =
    fitted.resume.summary.length > 0 ? { ...resume, summary: [] } : resume;
  const modelBase: TailoredResume =
    fitted.resume.summary.length > 0 ? { ...fitted.resume, summary: [] } : fitted.resume;
  if (
    !validateTailoredResume(resume, master, job).ok ||
    checkModelResume(modelText, master, job, modelBase).length > 0 ||
    unbackedWords(resume, master).length > 0 ||
    // An approved thesis is Paul's own words and its own check's (NS-424 holds the model's).
    meaningChanges(modelText, master).length > 0
  ) {
    return keep("invalid");
  }
  const pdf = await renderResumePdf(resume, master);
  // Reworded lines can be longer: one that no longer fits the page keeps the fitted resume.
  if (pdf.pages > fitted.pdf.pages) return keep("too_long");
  // A reworded line with a character the font can't show (NS-424): the plain page goes out
  // instead, so the model's wording never turns a good page into a refusal.
  if (pdf.lost > fitted.pdf.lost) return keep("invalid");
  return { fitted: { resume, pdf }, outcome: "used" };
}

// Use the resume's own evidence snapshot so a re-import cannot mix one version's thesis
// citations with another version's resume. The ordinary resume checks still apply.
async function fitWithThesis(
  master: MasterResume,
  job: TailorJob,
  thesis: DraftedThesis | null,
  choices: { keep: ReadonlySet<string>; leaveOut: ReadonlySet<string> },
): Promise<FittedResume> {
  if (thesis === null) return tailorToPages(master, job, choices);
  const profile = {
    roles: master.roles.map(({ isCurrent, ...role }) => ({ ...role, current: isCurrent })),
    atoms: master.atoms.map(({ id, roleId, sourceQuote }) => ({ id, roleId, quote: sourceQuote })),
    skills: master.skills,
  };
  if (thesisProblems(thesis, profile, new Date().toISOString().slice(0, 7)).length > 0) {
    return tailorToPages(master, job, choices);
  }
  const { text, atomIds } = thesis;
  const fitted = await tailorToPages(master, job, { summary: [{ text, atomIds }], ...choices });
  if (
    fitted.pdf.pages > RESUME_MAX_PAGES ||
    // A summary with a character the font can't show (NS-424) would refuse every page: the page
    // goes without it instead.
    fitted.pdf.lost > 0 ||
    !validateTailoredResume(fitted.resume, master, job).ok
  ) {
    return tailorToPages(master, job, choices);
  }
  return fitted;
}

// Counts and flags for the event: never a line, skill or requirement.
function summarize(
  resume: TailoredResume,
  validation: TailorValidation,
  score: PreSendScore,
  dropped: number,
): TailorSummary {
  const lines = [...resume.summary, ...resume.sections.flatMap((s) => s.lines)];
  // The section the page budget kept (NS-231): 0 and 0 without one.
  const work = resume.independentWork?.entries ?? [];
  return {
    lines: lines.length,
    atoms: new Set(lines.flatMap((l) => l.atomIds)).size,
    addedSkills: resume.skills.filter((s) => s.added).length,
    droppedSkills: dropped,
    notClaimed: resume.notClaimed.length,
    keywordsCovered: score.keywords.covered,
    keywordsTotal: score.keywords.total,
    titleMatch: score.title,
    atsPass: score.ats.pass,
    valid: validation.ok,
    failures: validation.ok ? 0 : validation.failures.length,
    workEntries: work.length,
    workLines: work.reduce((n, e) => n + e.lines.length, 0),
  };
}
