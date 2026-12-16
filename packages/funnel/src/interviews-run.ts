import {
  cancelInterview,
  type Db,
  readLinkCandidates,
  recordDeadLetter,
  recordInterviewDetection,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { type CalendarAccess, createCalendarClient, runInterviewDetection } from "@northstar/inbox";
import type { CallGuard } from "@northstar/llm";
import { type InterviewsRun, toInterviewCandidates } from "./interviews.js";

// One run of interview detection (NS-240 slice 6, NS-320 slice 3) with a Calendar token its caller
// holds: `funnel interviews` asks for consent each run (ADR-0026), and the worker uses the stored
// read-only grant (ADR-0040). Counts only come back.

export type InterviewsRunDeps = {
  db: Db;
  candidateId: CandidateId;
  // The stored `calendar` breaker.
  guard: CallGuard;
  access: CalendarAccess;
};

export async function runInterviewsWith(deps: InterviewsRunDeps): Promise<InterviewsRun> {
  const { db, candidateId, guard, access } = deps;
  // Stays null when the run stops before reading the applications (the calendar read is first).
  let applications: number | null = null;
  let withDomains: number | null = null;
  const report = await runInterviewDetection({
    // Every read goes through the stored `calendar` breaker.
    calendar: createCalendarClient({
      access,
      fetch,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      random: Math.random,
      guard,
    }),
    candidateId,
    candidates: async () => {
      const rows = await readLinkCandidates(db, candidateId);
      applications = rows.length;
      withDomains = rows.filter((r) => (r.companyDomains ?? []).length > 0).length;
      return toInterviewCandidates(rows);
    },
    cancel: (id) => cancelInterview(db, candidateId, id),
    offerRoles: async (options) => {
      for (const detection of options) {
        const result = await recordInterviewDetection(db, { candidateId, detection });
        if (!result.ok) {
          if (result.error.kind === "DailyLimit") break;
          throw Error(result.error.kind);
        }
      }
    },
    record: (detection) => recordInterviewDetection(db, { candidateId, detection }),
    deadLetter: (letter) => recordDeadLetter(db, { candidateId, ...letter }),
    now: () => new Date(),
  });
  return { report, applications, withDomains };
}
