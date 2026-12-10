import type { CandidateId } from "@northstar/domain";
import { type GoogleWritePorts, googleWriteAccess, type WriteAccess } from "../google/writes.js";
import { CalendarWriteAccess } from "./access.js";

// The Calendar writer's token from the stored write grant (NS-415, ADR-0051 item 3), in place of
// a per-run consent: unwrapped here straight into the writer's own `CalendarWriteAccess`, so no
// caller ever holds a token another writer, or a reader, could use. Its scopes are Google's own
// answer, so `hasWriteScope` still decides `scope_missing`.
export type StoredCalendarAccess =
  | { kind: "ok"; access: CalendarWriteAccess }
  | Exclude<WriteAccess, { kind: "ok" }>;

export async function storedCalendarAccess(
  ports: GoogleWritePorts,
  candidateId: CandidateId,
): Promise<StoredCalendarAccess> {
  const got = await googleWriteAccess(ports, candidateId);
  if (got.kind !== "ok") return got;
  return { kind: "ok", access: new CalendarWriteAccess(got.token.value(), got.token.scopes) };
}
