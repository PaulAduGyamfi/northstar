import {
  cardServing,
  countCardView,
  type Db,
  publishCard,
  readCardRequestView,
  readCardStatus,
  readLiveCardView,
  requestCardPublish,
  revokeCardLink,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { CardPublishPorts } from "./career-dna-publish.js";
import type { PublicCardPorts } from "./public-card.js";

// The share card's ports bound to the Publish Gateway's write path (NS-525 part 4b). Each refusal
// becomes a fixed code the page words; a token passes straight from publishCard to the answer.

const REQUEST_CODE: Record<string, string> = {
  Off: "off",
  Paused: "paused",
  NoReport: "no_report",
  CantShow: "cant_show",
  AlreadyWaiting: "already_waiting",
};

const PUBLISH_CODE: Record<string, string> = {
  Off: "off",
  Paused: "paused",
  DailyLimit: "daily_limit",
  NotFound: "not_found",
  Changed: "changed",
};

// A filing refusal's fixed code; anything not listed (BadClick) reads as `refused`.
export const requestCode = (kind: string): string => REQUEST_CODE[kind] ?? "refused";

// A publish refusal's fixed code. Inside the approval's undo window it is `wait`: the page reads
// when Publish opens from GET /career-dna/share's `ready.effectiveAt`.
export function publishCode(error: { kind: string; reason?: string }): string {
  if (error.kind === "NotApproved")
    return error.reason === "UndoWindowOpen" ? "wait" : "not_approved";
  return PUBLISH_CODE[error.kind] ?? "refused";
}

export function cardPublishPorts(
  db: Db,
  candidateId: () => Promise<CandidateId>,
): CardPublishPorts {
  return {
    status: async () => readCardStatus(db, await candidateId()),
    request: async ({ choices, clickKey }) => {
      const filed = await requestCardPublish(db, {
        candidateId: await candidateId(),
        choices,
        clickKey,
      });
      return filed.ok
        ? { ok: true, requestId: filed.value.requestId }
        : { ok: false, code: requestCode(filed.error.kind) };
    },
    publish: async (decisionId) => {
      const done = await publishCard(db, { candidateId: await candidateId(), decisionId });
      if (done.ok) return { ok: true, ...done.value };
      return { ok: false, code: publishCode(done.error) };
    },
    revoke: async () => revokeCardLink(db, { candidateId: await candidateId(), reason: "by_you" }),
    requestView: async (requestId) => readCardRequestView(db, await candidateId(), requestId),
  };
}

// The public read (public-card.ts): by the token's hash only, never a candidate from a session.
export function publicCardPorts(db: Db): PublicCardPorts {
  return {
    serving: (hash) => cardServing(db, hash),
    readView: (hash) => readLiveCardView(db, hash),
    countView: (hash) => countCardView(db, hash),
  };
}
