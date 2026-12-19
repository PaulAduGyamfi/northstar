import { type CandidateId, isApplicationStatus, isTerminal } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { outreachTarget } from "./outreach-schema.js";
import {
  type KnownFromDb,
  MAX_OUTREACH_PER_DAY,
  notesFiledToday,
  type OutreachRoleDb,
} from "./outreach-write.js";
import { inSpan } from "./resilience-event.js";
import { application, company, job } from "./schema.js";

// What a note to one person is drafted from (NS-538 slice 4b-3, OUT-004), read-only: the target
// Paul picked (the candidate's own), and the job of the application they are about. The address
// goes only into the note filed for Paul's approval; the posting's title, company and text are
// untrusted and reach the model only inside untrustedBlock. Never in an event, span or log.

export type OutreachDraftInput = {
  targetId: string;
  firstName: string;
  role: OutreachRoleDb;
  knownFrom: KnownFromDb;
  email: string;
  optedOut: boolean;
  // The application ended (rejected or withdrawn): no new note is drafted for it.
  ended: boolean;
  // The day's notes reached MAX_OUTREACH_PER_DAY: asked before the model is paid. The filing
  // counts again under the candidate's lock, which stays the rule.
  dayFull: boolean;
  title: string | null;
  company: string | null;
  posting: string;
};

// Null when the target isn't this candidate's (or doesn't exist).
export async function readOutreachDraftInput(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  targetId: string,
): Promise<OutreachDraftInput | null> {
  return inSpan("db.outreach.draft_input_read", {}, async () => {
    const [row] = await db
      .select({
        targetId: outreachTarget.id,
        firstName: outreachTarget.firstName,
        role: outreachTarget.role,
        knownFrom: outreachTarget.knownFrom,
        email: outreachTarget.email,
        optedOutAt: outreachTarget.optedOutAt,
        status: application.status,
        title: job.title,
        company: company.name,
        description: job.description,
      })
      .from(outreachTarget)
      // The application and job are the candidate's own, as the target is.
      .innerJoin(
        application,
        and(
          eq(application.id, outreachTarget.applicationId),
          eq(application.candidateId, candidateId),
        ),
      )
      .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
      .leftJoin(company, eq(company.id, job.companyId))
      .where(and(eq(outreachTarget.id, targetId), eq(outreachTarget.candidateId, candidateId)));
    if (!row) return null;
    return {
      targetId: row.targetId,
      firstName: row.firstName,
      role: row.role as OutreachRoleDb,
      knownFrom: row.knownFrom as KnownFromDb,
      email: row.email,
      optedOut: row.optedOutAt !== null,
      // An unknown status reads as ended: nothing is drafted for an application we can't place.
      ended: !isApplicationStatus(row.status) || isTerminal(row.status),
      dayFull: (await notesFiledToday(db, candidateId)) >= MAX_OUTREACH_PER_DAY,
      title: row.title,
      company: row.company,
      posting: row.description ?? "",
    };
  });
}
