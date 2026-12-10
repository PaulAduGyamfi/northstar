import { createHash } from "node:crypto";
import type {
  SaveTailoredInput,
  TailorInput,
  TailorInputError,
  TailorSummary,
} from "@northstar/db";
import { type DraftedThesis, thesisProblems } from "../thesis-draft.js";
import { applySkillToggles, diffResume, type ResumeDiff } from "./diff.js";
import { type FittedResume, preSendScoreFromPdf, tailorToPages } from "./fit.js";
import { type ModelTailorResult, unbackedWords } from "./model-tailor.js";
import { renderResumePdf } from "./pdf.js";
import { contactLines } from "./render.js";
import type { PreSendScore } from "./score.js";
import type {
  MasterResume,
  MasterWork,
  ResumeContact,
  TailoredResume,
  TailorJob,
} from "./types.js";
import { type TailorValidation, validateTailoredResume } from "./validate.js";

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
  // Paul's stored contact details (readContact), or null before he sets them. They head every
  // tailored resume (NS-333), so an employer's copy says whose it is.
  readContact?: () => Promise<ResumeContact | null>;
  // The newest approved positioning thesis (NS-231, DX-009).
  readThesis?: () => Promise<DraftedThesis | null>;
  // The model's rewording (NS-187, TLR-001): tailorWithModel, turned on, through the caller's
  // gateway, for the fitted resume's line budget. Absent, the resume is the deterministic one.
  reword?: (master: MasterResume, job: TailorJob, maxLines: number) => Promise<ModelTailorResult>;
  // How long the rewording may take before the deterministic resume goes out instead: well inside
  // the caller's own step limit (the worker's tailor activity has 2 minutes), so a slow call never
  // fails the tailoring. Default REWORD_TIMEOUT_MS.
  rewordTimeoutMs?: number;
};

export const REWORD_TIMEOUT_MS = 60_000;

// What became of the model's rewording: used, not asked (no `reword` port), or why the
// deterministic resume was kept. Codes only, for the caller's span.
export type RewordOutcome =
  | "used"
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
  const fitted = await fitWithThesis(master, job, thesis ?? null);
  const added = new Set(
    fitted.resume.skills.filter((s) => s.added).map((s) => s.name.toLowerCase()),
  );
  const bad = drop.filter((name) => !added.has(name.toLowerCase()));
  if (bad.length > 0) return { kind: "bad_toggle", names: bad };
  // Paul's own toggles are a hand-made resume: the model never rewords one (`profile tailor`).
  const worded =
    deps.reword === undefined
      ? { fitted, outcome: "not_asked" as const }
      : drop.length > 0
        ? { fitted, outcome: "toggles" as const }
        : await rewordFitted(
            deps.reword,
            master,
            job,
            fitted,
            deps.rewordTimeoutMs ?? REWORD_TIMEOUT_MS,
          );
  const resume = applySkillToggles(worded.fitted.resume, [...drop]);
  // Toggles change the page: score what will actually be sent.
  const pdf = drop.length === 0 ? worded.fitted.pdf : await renderResumePdf(resume, master);
  const validation = validateTailoredResume(resume, master, job);
  const score = await preSendScoreFromPdf({ master, job, resume, pdf: pdf.bytes });
  const diff = diffResume(master, resume);
  const { version, saved } = await deps.save({
    jobId: input.value.job.id,
    profileSourceId: input.value.profileSourceId,
    resume,
    validation,
    score,
    droppedSkills: [...drop],
    summary: summarize(resume, validation, score, drop.length),
    // The PDF just scored: the one an application will send (NS-227).
    pdf: pdf.bytes,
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
    resume,
    validation,
    score,
    diff,
    pages: pdf.pages,
    version,
    saved,
    reword: worded.outcome,
  };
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
  let result: ModelTailorResult | "timed_out";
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
  if (result === "timed_out") return keep("timed_out");
  if (result.kind === "deterministic") return keep(result.reason);
  // The same lines, in the same sections and order, as the page that fitted: never another
  // selection (the model's base is the deterministic tailor at that budget).
  const shape = (r: TailoredResume) =>
    JSON.stringify(r.sections.map((s) => [s.roleId, s.lines.map((l) => l.atomIds)]));
  if (shape(result.resume) !== shape(fitted.resume)) return keep("shape");
  // An approved thesis is Paul's own summary: it stays, whatever the model wrote.
  const resume: TailoredResume =
    fitted.resume.summary.length > 0
      ? { ...result.resume, summary: fitted.resume.summary }
      : result.resume;
  // tailorWithModel ran these already; checked again here, whatever the port returned.
  if (!validateTailoredResume(resume, master, job).ok || unbackedWords(resume, master).length > 0) {
    return keep("invalid");
  }
  const pdf = await renderResumePdf(resume, master);
  // Reworded lines can be longer: one that no longer fits the page keeps the fitted resume.
  if (pdf.pages > fitted.pdf.pages) return keep("too_long");
  return { fitted: { resume, pdf }, outcome: "used" };
}

// Use the resume's own evidence snapshot so a re-import cannot mix one version's thesis
// citations with another version's resume. The ordinary resume checks still apply.
async function fitWithThesis(
  master: MasterResume,
  job: TailorJob,
  thesis: DraftedThesis | null,
): Promise<FittedResume> {
  if (thesis === null) return tailorToPages(master, job);
  const profile = {
    roles: master.roles.map(({ isCurrent, ...role }) => ({ ...role, current: isCurrent })),
    atoms: master.atoms.map(({ id, roleId, sourceQuote }) => ({ id, roleId, quote: sourceQuote })),
    skills: master.skills,
  };
  if (thesisProblems(thesis, profile, new Date().toISOString().slice(0, 7)).length > 0) {
    return tailorToPages(master, job);
  }
  const { text, atomIds } = thesis;
  const fitted = await tailorToPages(master, job, { summary: [{ text, atomIds }] });
  if (fitted.pdf.pages > 1 || !validateTailoredResume(fitted.resume, master, job).ok) {
    return tailorToPages(master, job);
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
