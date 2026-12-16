import { readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { createInterface, type Interface } from "node:readline/promises";
import {
  abandonInterview,
  acquireCall,
  connectDb,
  currentResumeHash,
  dbSpendMeter,
  decideSuggestion,
  isSubsystemOn,
  loadDbConfig,
  nextAtomForInterview,
  readAuditInput,
  readCareerDnaHistory,
  readContact,
  readCurrentThesis,
  readEmploymentFacts,
  readGrowthEvidence,
  readGrowthSettings,
  readGrowthTracks,
  readIndependentWork,
  readInterviewAnswers,
  readLatestAudit,
  readNewestVoice,
  readProfile,
  readProfileSettings,
  readResumeChoices,
  readScoringProfile,
  readSourceAtoms,
  readSourceRoles,
  readStories,
  readTailorInput,
  readThesisProfile,
  recordAnswer,
  recordCallOutcome,
  recordDraftOutcome,
  recordFactsCheck,
  recordFactualAnswer,
  recordGrowthTouch,
  rejectedKeys,
  reviewVoiceProfile,
  saveApprovedStory,
  saveApprovedThesis,
  saveCareerDnaReport,
  saveResumeAudit,
  saveTailoredResume,
  saveVoiceProfile,
  saveWeekPlan,
  setContact,
  setEmploymentFacts,
  setGrowthSettings,
  setGrowthTracks,
  setIndependentWork,
  setProfileSetting,
  soleCandidate,
  startInterview,
  writeProfileImport,
} from "@northstar/db";
import {
  type CallGuard,
  createAnthropicClient,
  createLlmGateway,
  loadLlmBudget,
  loadLlmConfig,
  type SpendMeter,
} from "@northstar/llm";
import { sql } from "drizzle-orm";
import { type AuditRunDeps, acceptSuggestion, rejectSuggestion, runAudit } from "./audit/run.js";
import { main, safeErrorSummary } from "./cli.js";
import { importResume } from "./import.js";
import { type Choice, runInterview, type Terminal } from "./interview.js";
import { profileExtractRoute } from "./route.js";
import { storyDraftRoute } from "./story-route.js";
import { tailorForJob } from "./tailor/run.js";
import { fileToText } from "./text.js";
import { draftTheses } from "./thesis-draft.js";

// Entry point for `pnpm --filter @northstar/profile profile …`. The only place in this package
// that reads process.env (DATABASE_URL, ANTHROPIC_API_KEY from .env.app, NS-235).
const { db, close } = connectDb(loadDbConfig(process.env));
// The model gateway, built only by commands that call the model, behind the stored kill
// switches and breakers (NS-206): agent:<route> and the anthropic breaker, read from Postgres on
// every call, so a switch flipped in the app holds the next call.
const gatewayWith = (guard: CallGuard, meter: SpendMeter) =>
  createLlmGateway({
    client: createAnthropicClient(
      loadLlmConfig({ ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }),
    ),
    now: () => performance.now(),
    guard,
    budget: {
      // The LLM spend cap (NS-176, ADR-0021): low routes pause first, fresh ones run longest.
      caps: loadLlmBudget({
        LLM_DAILY_CAP_USD: process.env.LLM_DAILY_CAP_USD,
        LLM_MONTHLY_CAP_USD: process.env.LLM_MONTHLY_CAP_USD,
        LLM_ROUTE_DAILY_CAPS_USD: process.env.LLM_ROUTE_DAILY_CAPS_USD,
      }),
      meter,
    },
  });
// Paul's keyboard, opened only for `interview` (an open readline keeps the process waiting).
let rl: Interface | undefined;
try {
  // Fail before calling the model if the database isn't reachable: no tokens on an import that
  // can't be saved.
  await db.execute(sql`select 1`);
  const candidateId = await soleCandidate(db);
  const guard: CallGuard = {
    isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
    acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
    report: async (dependency, outcome, probeToken) => {
      await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
    },
  };
  const gateway = () =>
    gatewayWith(
      guard,
      dbSpendMeter(db, () => candidateId),
    );
  // The resume audit's storage (NS-190), on packages/db's one write path for it.
  const auditDeps: AuditRunDeps = {
    readInput: () => readAuditInput(db, candidateId),
    rejected: (sourceId) => rejectedKeys(db, candidateId, sourceId),
    save: (input) => saveResumeAudit(db, { ...input, candidateId }),
    readLatest: () => readLatestAudit(db, candidateId),
    decide: (input) => decideSuggestion(db, { ...input, candidateId }),
  };
  const exitCode = await main({
    argv: process.argv.slice(2),
    print: (line) => console.log(printable(line)),
    // pnpm runs scripts from the package folder; resolve the path from where Paul ran pnpm.
    readText: (path) => fileToText(resolve(process.env.INIT_CWD ?? process.cwd(), path)),
    readOriginal: async (path) => {
      const file = resolve(process.env.INIT_CWD ?? process.cwd(), path);
      if ((await stat(file)).size > 5 * 1024 * 1024) throw new Error("Resume exceeds 5 MB");
      return new Uint8Array(await readFile(file));
    },
    runImport: (fileName, text, { reimport, original }) =>
      importResume(
        {
          gateway: gateway(),
          route: profileExtractRoute(),
          currentHash: () => currentResumeHash(db, candidateId, original),
          store: (input) => writeProfileImport(db, input),
        },
        { candidateId, fileName, text, reimport, ...(original ? { original } : {}) },
      ),
    readProfile: () => readProfile(db, candidateId),
    runInterview: (atomId) => {
      rl = createInterface({ input: process.stdin, output: process.stdout });
      return runInterview(
        {
          terminal: readlineTerminal(rl),
          gateway: gateway(),
          route: storyDraftRoute(),
          store: {
            nextAtom: (id) => nextAtomForInterview(db, candidateId, id),
            start: (input) => startInterview(db, { candidateId, ...input }),
            answers: (interviewId) => readInterviewAnswers(db, candidateId, interviewId),
            record: async (input) => {
              await recordAnswer(db, { candidateId, ...input });
            },
            draftOutcome: (input) => recordDraftOutcome(db, { candidateId, ...input }),
            approve: ({ interviewId, draft, promptVersion, model, traceId }) =>
              saveApprovedStory(db, {
                candidateId,
                interviewId,
                story: {
                  title: draft.title,
                  situation: draft.situation.text,
                  task: draft.task.text,
                  action: draft.action.text,
                  result: draft.result.text,
                  competencies: draft.competencies,
                },
                atomIds: draft.atomIds,
                promptVersion,
                model,
                traceId,
              }),
            abandon: (input) => abandonInterview(db, { candidateId, ...input }),
          },
        },
        atomId === undefined ? {} : { atomId },
      );
    },
    readStories: () => readStories(db, candidateId),
    setFacts: (positions) => setEmploymentFacts(db, { candidateId, positions }),
    readFacts: () => readEmploymentFacts(db, candidateId),
    // Independent work (NS-196): Paul's own file, stored as a new version.
    setIndependentWork: (entries) => setIndependentWork(db, { candidateId, entries }),
    readIndependentWork: () => readIndependentWork(db, candidateId),
    // Growth tracks and the week's plan (NS-210).
    now: () => new Date(),
    setGrowthTracks: (tracks) => setGrowthTracks(db, { candidateId, tracks }),
    readGrowthTracks: () => readGrowthTracks(db, candidateId),
    recordGrowthTouch: (key) => recordGrowthTouch(db, { candidateId, key }),
    readGrowthSettings: () => readGrowthSettings(db, candidateId),
    setGrowthSettings: (settings) => setGrowthSettings(db, { candidateId, settings }),
    saveWeekPlan: (input) => saveWeekPlan(db, { candidateId, ...input }),
    // The voice profile (NS-222): Paul's samples read like his resume, from where he ran pnpm.
    readSample: (path) => fileToText(resolve(process.env.INIT_CWD ?? process.cwd(), path)),
    saveVoiceProfile: async (measures) => saveVoiceProfile(db, { candidateId, measures }),
    readNewestVoice: () => readNewestVoice(db, candidateId),
    reviewVoiceProfile: (input) => reviewVoiceProfile(db, { candidateId, ...input }),
    // Paul's contact details for application packages (NS-227).
    setContact: (contact) => setContact(db, { candidateId, contact }),
    readContact: () => readContact(db, candidateId),
    // The Career DNA report and its history (NS-130 slice 5).
    readScoringProfile: () => readScoringProfile(db, candidateId),
    readCareerDnaHistory: () => readCareerDnaHistory(db, candidateId),
    readSourceAtoms: (kind) => readSourceAtoms(db, candidateId, kind),
    readGrowthAtoms: () => readGrowthEvidence(db, candidateId),
    saveCareerDnaReport: (snapshot) => saveCareerDnaReport(db, { candidateId, snapshot }),
    recordCheck: (claims, mismatches) => recordFactsCheck(db, { candidateId, claims, mismatches }),
    readThesisProfile: () => readThesisProfile(db, candidateId),
    // On since NS-195: real recordings and a real baseline since NS-266, and Paul's "Turn them all
    // on by default". The gateway (and the API key) is built only when a draft is asked for.
    draftTheses: (profile, asOf) =>
      draftTheses(
        { gateway: { call: (route, input) => gateway().call(route, input) }, enabled: true },
        profile,
        asOf,
      ),
    saveThesis: (text, atomIds) => saveApprovedThesis(db, { candidateId, text, atomIds }),
    readThesis: () => readCurrentThesis(db, candidateId),
    month: () => new Date().toISOString().slice(0, 7),
    readLinkedinExport: async (folder) => {
      const dir = resolve(process.env.INIT_CWD ?? process.cwd(), folder);
      const positions = await readOptional(join(dir, "Positions.csv"));
      if (positions === undefined) return null;
      const education = await readOptional(join(dir, "Education.csv"));
      const skills = await readOptional(join(dir, "Skills.csv"));
      return {
        positions,
        ...(education === undefined ? {} : { education }),
        ...(skills === undefined ? {} : { skills }),
      };
    },
    storeImport: (input) => writeProfileImport(db, { ...input, candidateId }),
    readLinkedinRoles: () => readSourceRoles(db, candidateId, "linkedin"),
    setSetting: (field, value, qualifier) =>
      setProfileSetting(db, {
        candidateId,
        field,
        value,
        ...(qualifier === undefined ? {} : { qualifier }),
      }),
    readSettings: () => readProfileSettings(db, candidateId),
    runTailor: (jobId, drop) =>
      tailorForJob(
        {
          readInput: (id) => readTailorInput(db, candidateId, id),
          save: (input) => saveTailoredResume(db, { ...input, candidateId }),
          // The independent-work section (NS-231): the newest stored version, entries as stored.
          readWork: async () => {
            const view = await readIndependentWork(db, candidateId);
            return view === null ? null : { version: view.version, entries: view.entries };
          },
          // Paul's stored contact heads the resume (NS-333), so an employer knows whose it is.
          readFacts: () => readEmploymentFacts(db, candidateId),
          readContact: () => readContact(db, candidateId),
          readThesis: () => readCurrentThesis(db, candidateId),
          // Paul's choices for this job's resume from the app (NS-413), so a tailoring here
          // never undoes them.
          readChoices: (id) => readResumeChoices(db, candidateId, id),
        },
        jobId,
        drop,
      ),
    runAudit: () => runAudit(auditDeps),
    acceptSuggestion: (key, line) => acceptSuggestion(auditDeps, key, line),
    rejectSuggestion: (key) => rejectSuggestion(auditDeps, key),
    recordFactualUse: (use) => recordFactualAnswer(db, { candidateId, kind: "factual", ...use }),
  });
  process.exitCode = exitCode;
} catch (error) {
  // Never let Node print the raw error: a database error's detail can quote resume text.
  console.error(`profile: ${safeErrorSummary(error)}`);
  process.exitCode = 1;
} finally {
  rl?.close();
  await close();
}

// The interview's terminal on readline. A closed input (Ctrl-D, Ctrl-C) reads as null, which the
// interview treats as "stop; answers so far are saved".
function readlineTerminal(rl: Interface): Terminal {
  // Closing input aborts the question that is waiting, so it settles as null instead of hanging.
  const stop = new AbortController();
  rl.on("close", () => stop.abort());
  // Without a listener, Ctrl-C only pauses readline and a pending question would hang.
  rl.on("SIGINT", () => rl.close());
  const question = async (prompt: string): Promise<string | null> => {
    if (stop.signal.aborted) return null;
    try {
      return await rl.question(printable(prompt), { signal: stop.signal });
    } catch {
      return null;
    }
  };
  return {
    print: (line) => console.log(printable(line)),
    ask: (q) => question(`\n${q}\n> `),
    choose: async (options) => {
      const menu = options.map((o) => `[${o[0]}]${o.slice(1)}`).join(" / ");
      for (;;) {
        const answer = await question(`${menu}? `);
        if (answer === null) return null;
        const picked = options.find((o: Choice) => o[0] === answer.trim().toLowerCase()[0]);
        if (picked) return picked;
      }
    },
  };
}

// Model output, resume text and pasted answers are shown in Paul's terminal: drop control
// characters (escape sequences could rewrite the screen or the window title). Tabs and newlines stay.
function printable(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

// A LinkedIn export's CSVs are well under a megabyte; anything this big is the wrong file.
const MAX_EXPORT_FILE_BYTES = 20 * 1024 * 1024;

// A file's text, or undefined when it doesn't exist (an optional CSV of the LinkedIn export).
// A file over the cap is refused before it is read into memory.
async function readOptional(path: string): Promise<string | undefined> {
  try {
    if ((await stat(path)).size > MAX_EXPORT_FILE_BYTES) {
      throw new Error(`${basename(path)}: larger than 20 MB, not a LinkedIn export file`);
    }
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  }
}
