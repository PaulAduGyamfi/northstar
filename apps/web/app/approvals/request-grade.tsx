import { type QueueItem, whoFor } from "../../src/approvals";
import { JobGrade } from "../../src/job-grade";

// A fresh posting's urgency already carries its score on older servers.
// Requests unrelated to a job (such as a password reveal) have no grade.
export function RequestGrade({ item }: { item: QueueItem }) {
  if (!item.fit && item.kind !== "application_package" && !whoFor(item)) return null;
  const fresh = item.urgency?.reason === "fresh_posting" ? item.urgency.fit : null;
  return <JobGrade score={item.fit?.score ?? fresh} band={item.fit?.band} />;
}
