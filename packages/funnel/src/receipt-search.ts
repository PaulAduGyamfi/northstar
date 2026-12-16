import {
  type Db,
  readRecordedMessageIds,
  receiptSearchTargets,
  recordReceiptProgress,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import {
  type GmailClient,
  GmailError,
  type LinkStepDeps,
  linkNewMessage,
  type MessageHeaders,
  tagFromDeliveredTo,
  taggedAddress,
} from "@northstar/inbox";

export type ReceiptHistory = {
  gmail: Pick<GmailClient, "listIds" | "getHeaders">;
  step: LinkStepDeps;
  before: Date;
};

// The inbox cursor may start after the application. Search only for receipts delivered
// to its own tag. Gmail search is a hint: run the regular authentication and linking
// checks, and never advance the ordinary cursor. No mailbox data goes into scan records.
export async function findOlderReceipts(
  db: Db,
  candidateId: CandidateId,
  { gmail, step, before }: ReceiptHistory,
  isOn: () => Promise<boolean>,
): Promise<"paused" | "more" | "done"> {
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(step.mailbox)) return "done";
  const targets = await receiptSearchTargets(db, candidateId, before);
  let budget = 10;
  for (const { handoffId, tag, through } of targets) {
    if (budget === 0) return "more";
    if (!(await isOn())) return "paused";
    const address = taggedAddress(step.mailbox, tag);
    const ids = (
      await gmail.listIds(
        `deliveredto:${address} {subject:applying subject:application subject:interest} -in:spam -in:trash`,
      )
    )
      .map((m) => m.id)
      .filter((id) => /^[0-9a-f]{1,32}$/.test(id) && (through === null || id > through))
      .sort();
    const known = await readRecordedMessageIds(db, candidateId, ids);
    let last = through;
    for (const id of ids) {
      if (known.has(id)) continue;
      if (!(await isOn())) return "paused";
      if (budget === 0 && last) {
        await recordReceiptProgress(db, candidateId, handoffId, last);
        return "more";
      }
      last = id;
      budget--;
      let headers: MessageHeaders;
      try {
        headers = await gmail.getHeaders(id);
      } catch (e) {
        if (e instanceof GmailError && e.status === 404) continue;
        throw e;
      }
      const delivered = tagFromDeliveredTo(headers.deliveredTo);
      if (headers.id !== id || delivered.kind !== "tag" || delivered.tag !== tag) continue;
      if (!(await isOn())) return "paused";
      await linkNewMessage(step, headers);
    }
    if (!(await isOn())) return "paused";
    await recordReceiptProgress(db, candidateId, handoffId, "done");
  }
  return "done";
}
