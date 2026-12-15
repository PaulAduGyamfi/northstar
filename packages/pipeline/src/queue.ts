import {
  countQueuedToday,
  createApplication,
  type Db,
  queueKey,
  readQueuePass,
} from "@northstar/db";
import { accountTenantOf, type CandidateId, oracleTenantOf } from "@northstar/domain";

// The queueing rule (NS-280 slice 1, MAT-003, APPLY-001): plain code, no model or network. A ready
// job whose newest Fit Score is in the queue band, with no application and an open posting,
// becomes a `queued` application started by Northstar, at most `dailyCap` a UTC day. Queueing
// submits nothing: the package step files with the Gate, and only an approval lets the Apply
// Gateway act (ADR-0002).

// APPLY-007's ceiling: the Apply Gateway sends at most 25 a day, so queueing more is waste.
export const MAX_QUEUE_DAILY_CAP = 25;

// #794 item 31: the rule queues no job whose posting date (else first-seen date) is more than this
// many days old. Freshness first (SRC-012): a month-old posting is likely filled, and tailoring
// and drafting for it spends a day's slot and model calls on an application that won't land. Paul
// can still prepare an older job himself.
export const MAX_QUEUE_AGE_DAYS = 30;

export type QueueResult = {
  // Applications this pass created.
  queued: number;
  // Already queued by an earlier pass or a racing one (the same idempotency key).
  replayed: number;
  // Candidates left for a later pass because the day's cap was reached.
  capped: number;
  // A job gone (deleted or another candidate's) between the read and the create.
  missing: number;
  // A job another path applied to (under its own key) between the read and the create: the
  // database's one-application-per-job key refused it, and the next pass leaves it out.
  taken: number;
  // Held back for an application not yet closed at the same company, or a fresher job there this
  // pass (NS-354): never tailored or sent to a model. Jobs shows them; Paul can still pick one.
  sameCompany: number;
  // Queue-band jobs no application package can be built for (NS-380, `preparableKind`): a job
  // site with no package step, such as Lever or Workday. Left out so they don't use the day's
  // cap and then stop for good; Jobs still lists them, and Paul can prepare one himself.
  cantPrepare: number;
  // Queue-band jobs whose posting is older than MAX_QUEUE_AGE_DAYS (#794 item 31): left out, never
  // tailored; Jobs still lists them, and Paul can prepare one himself.
  tooOld: number;
  // Queue-band jobs a stored duplicate suggestion pairs with a job Paul already applied to
  // (NS-409): the same role, so never tailored or put to him again. Jobs names the job applied
  // to, and Paul can still prepare one himself.
  duplicate: number;
};

const UNIQUE_VIOLATION = "23505";
const codeOf = (error: unknown): unknown =>
  (error as { code?: unknown }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;

// The one key per job: a repeat, a retry or a racing pass replays the first application. It lives
// in packages/db since NS-293, so Paul's own "Prepare an application" shares it.
export { queueKey };

// Whether Northstar can fill a job site's form behind its account wall (ADR-0039 item 2). Not yet:
// Workday's pages after sign-in aren't recorded (NS-322 open question 4, Paul's to record), so a
// job whose page is on a Workday career site would read no form and stop for Paul after using a
// day's slot. The rule leaves them out until then; Paul can still prepare one himself.
export const ACCOUNT_WALL_FORMS_READY = false;

// The page the general filler or Oracle's producer may open for the queue: the caller's own
// check, and never an account-wall site while its forms aren't ready. Oracle sites are queued
// since NS-391 slice 4c, which chooses in their address boxes.
export function queueMayOpen(mayOpen?: (url: string) => boolean): (url: string) => boolean {
  return (url) =>
    (ACCOUNT_WALL_FORMS_READY || accountTenantOf(url) === null) && (mayOpen?.(url) ?? true);
}

// An Oracle posting's code sign-in needs the stored Google reads (NS-423): without them the
// submission can't run, so the queue leaves the job out (it would use a day's slot and Paul's OK
// and then never go out) until they are set up. The worker's starter and the Jobs page share it.
export function oracleWaitsForReads(
  mayOpen: (url: string) => boolean,
  readsReady: boolean,
): (url: string) => boolean {
  return (url) => mayOpen(url) && (readsReady || oracleTenantOf(url) === null);
}

export async function queueReadyJobs(
  db: Db,
  candidateId: CandidateId,
  // `mayOpen`: the caller's `termsFor` check (packages/sources), so a job whose only page is on a
  // prohibited site is never queued (NS-380).
  options: { dailyCap: number; mayOpen?: (url: string) => boolean },
): Promise<QueueResult> {
  if (!Number.isInteger(options.dailyCap) || options.dailyCap < 1) {
    throw new RangeError("dailyCap must be a whole number of at least 1");
  }
  // Clamped to APPLY-007's 25: a larger cap is quietly lowered, never refused.
  const cap = Math.min(options.dailyCap, MAX_QUEUE_DAILY_CAP);
  const pass = await readQueuePass(db, candidateId, {
    mayOpen: queueMayOpen(options.mayOpen),
    maxAgeDays: MAX_QUEUE_AGE_DAYS,
  });
  const candidates = pass.jobIds;
  const result: QueueResult = {
    queued: 0,
    replayed: 0,
    capped: 0,
    missing: 0,
    taken: 0,
    sameCompany: pass.sameCompany,
    cantPrepare: pass.cantPrepare,
    tooOld: pass.tooOld,
    duplicate: pass.duplicate,
  };
  let room = Math.max(0, cap - (await countQueuedToday(db, candidateId)));
  for (const jobId of candidates) {
    if (room === 0) {
      result.capped++;
      continue;
    }
    let created: Awaited<ReturnType<typeof createApplication>>;
    try {
      created = await createApplication(db, {
        candidateId,
        jobId,
        status: "queued",
        startedBy: "northstar",
        idempotencyKey: queueKey(jobId),
      });
    } catch (error) {
      // Another path applied to the job under its own key since the read: counted, so one job
      // never stops the rest. Anything else is a real failure and is thrown.
      if (codeOf(error) !== UNIQUE_VIOLATION) throw error;
      result.taken++;
      continue;
    }
    if (!created.ok) {
      if (created.error.kind === "LinkedApplication") {
        result.duplicate++;
        continue;
      }
      // JobNotFound only: the key is per job and the status an entry one, so the others can't
      // happen here.
      result.missing++;
      continue;
    }
    if (created.value.replayed) result.replayed++;
    else result.queued++;
    // A replay uses room too: the reader leaves out applied-to jobs, so a replay means a racing
    // pass queued it, and counting it keeps two racing passes within the day's cap together.
    room--;
  }
  return result;
}
