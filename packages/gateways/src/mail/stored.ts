import type { CandidateId } from "@northstar/domain";
import { type GoogleWritePorts, googleWriteAccess, type WriteAccess } from "../google/writes.js";
import { GmailComposeAccess } from "./access.js";

// The draft writer's token from the stored write grant (NS-415, ADR-0052 item 3), in place of a
// per-run consent: the grant is swapped for an access token in src/google/writes.ts and unwrapped
// here straight into the writer's own `GmailComposeAccess`, so no caller ever holds a token another
// writer, or a reader, could use. Its scopes are Google's own answer, so `hasComposeScope` still
// decides `scope_missing`.
export type StoredComposeAccess =
  | { kind: "ok"; access: GmailComposeAccess }
  | Exclude<WriteAccess, { kind: "ok" }>;

export async function storedComposeAccess(
  ports: GoogleWritePorts,
  candidateId: CandidateId,
): Promise<StoredComposeAccess> {
  const got = await googleWriteAccess(ports, candidateId);
  if (got.kind !== "ok") return got;
  return { kind: "ok", access: new GmailComposeAccess(got.token.value(), got.token.scopes) };
}
