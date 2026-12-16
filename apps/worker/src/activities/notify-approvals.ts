import { MAX_APPROVAL_PUSHES_PER_PASS } from "@northstar/db";
import {
  type CandidateId,
  MAX_WAITING_MORE,
  PUSH_REQUEST_KINDS,
  type PushRequestKind,
} from "@northstar/domain";
import type { ClaimedItem, NotifyPorts } from "./notify.js";

// The notifier's approval step (NS-204 slice 2, APR-003): each request waiting in Paul's Queue
// gets one push, at most once. The first MAX_APPROVAL_PUSHES_PER_PASS of a pass go out one by
// one, each opening its request in the Queue; the rest of the pass's requests are claimed together
// and share one overflow push ("N more waiting in the Queue"), so a burst never floods Paul's
// phone and none is pushed again later. A push names a request's id and kind code only, and
// never approves: Paul approves in the Queue, signed in (decision on #162).
// Since NS-353 routine requests (answers, follow-up emails, prep times) are never pushed one by
// one: they share one quick-items push, at most once a UTC day. Those waiting after it stay
// unclaimed for the next day's push.

type ApprovalPorts = Pick<
  NotifyPorts,
  | "isOn"
  | "approvalsToNotify"
  | "claimApproval"
  | "claimApprovals"
  | "claimApplicationDigest"
  | "recordApproval"
  | "routine"
  | "quickItemsToday"
  | "onRoutineError"
>;

const KINDS: ReadonlySet<string> = new Set(PUSH_REQUEST_KINDS);

// "done" when the step finished, "switched_off" when Paul turned push off mid-step, "held" when
// every send of a push was held back, so the pass stops (pushOne's own rule).
export async function pushApprovals(
  ports: ApprovalPorts,
  candidateId: CandidateId,
  pushOne: (item: ClaimedItem) => Promise<boolean>,
): Promise<"done" | "switched_off" | "held"> {
  // Only a kind a push has words for; anything else (a reveal) is never pushed or claimed.
  const pending = (await ports.approvalsToNotify(candidateId)).filter((r) => KINDS.has(r.kind));
  const all = ports.claimApplicationDigest
    ? pending.filter((r) => r.kind !== "application_package")
    : pending;
  const ids = pending.filter((r) => r.kind === "application_package").map((r) => r.requestId);
  if (ports.claimApplicationDigest && ids.length) {
    if (!(await ports.isOn(candidateId))) return "switched_off";
    const covered = await ports.claimApplicationDigest(candidateId, ids);
    const first = covered[0];
    if (first) {
      const one = covered.length === 1;
      const go = await pushOne({
        notificationId: first.notificationId,
        payload: one
          ? { v: 1, kind: "approval", id: first.requestId, request: "application_package" }
          : { v: 1, kind: "application_waiting", count: covered.length },
        record: (counts) =>
          ports.recordApproval(candidateId, { covered, overflow: !one, ...counts }),
        letterSubject: one ? `approval:${first.requestId}` : `candidate:${candidateId}`,
      });
      if (!go) return "held";
    }
  }
  // Routine ones wait for the day's quick-items push; a failed read makes none routine, so each is
  // pushed as before rather than never, and the failure is logged by class. (Those one-by-one
  // claims count as the day's quick push, so later routine requests wait for the next day.)
  const routine = new Set(
    await ports
      .routine(
        candidateId,
        all.map((r) => r.requestId),
      )
      .catch((error: unknown) => {
        ports.onRoutineError(error instanceof Error ? error.constructor.name : typeof error);
        return [] as string[];
      }),
  );
  const listed = all.filter((r) => !routine.has(r.requestId));
  const quick = all.filter((r) => routine.has(r.requestId)).map((r) => r.requestId);
  const step = await pushOneByOne(ports, candidateId, listed, pushOne);
  if (step !== "done" || quick.length === 0) return step;
  return pushQuickItems(ports, candidateId, quick, pushOne);
}

// The day's one quick-items push: nothing when it already went out today, else every routine
// request waiting (up to the payload's bound) claimed together, all or nothing, and counted.
async function pushQuickItems(
  ports: ApprovalPorts,
  candidateId: CandidateId,
  requestIds: string[],
  pushOne: (item: ClaimedItem) => Promise<boolean>,
): Promise<"done" | "switched_off" | "held"> {
  if (await ports.quickItemsToday(candidateId)) return "done";
  if (!(await ports.isOn(candidateId))) return "switched_off";
  const covered = await ports.claimApprovals(candidateId, requestIds.slice(0, MAX_WAITING_MORE));
  const [first] = covered;
  if (!first) return "done";
  const go = await pushOne({
    notificationId: first.notificationId,
    payload: { v: 1, kind: "quick_items", count: covered.length },
    record: (counts) =>
      ports.recordApproval(candidateId, { covered, overflow: true, quickItems: true, ...counts }),
    letterSubject: `candidate:${candidateId}`,
  });
  return go ? "done" : "held";
}

// Every other request: one by one up to MAX_APPROVAL_PUSHES_PER_PASS, then one overflow push.
async function pushOneByOne(
  ports: ApprovalPorts,
  candidateId: CandidateId,
  listed: ReadonlyArray<{ requestId: string; kind: string }>,
  pushOne: (item: ClaimedItem) => Promise<boolean>,
): Promise<"done" | "switched_off" | "held"> {
  let alone = 0;
  let next = 0;
  // Pushes of their own, until five were claimed: a request decided meanwhile (its claim answers
  // `resolved`) uses no slot.
  for (; next < listed.length && alone < MAX_APPROVAL_PUSHES_PER_PASS; next++) {
    const request = listed[next];
    if (!request) break;
    // Asked before each claim, as for handoffs: a switch Paul flips mid-pass stops it at once.
    if (!(await ports.isOn(candidateId))) return "switched_off";
    const claim = await ports.claimApproval(candidateId, request.requestId);
    if (claim.kind !== "claimed") continue;
    alone++;
    const one = { notificationId: claim.notificationId, requestId: request.requestId };
    const go = await pushOne({
      notificationId: claim.notificationId,
      payload: {
        v: 1,
        kind: "approval",
        id: request.requestId,
        request: request.kind as PushRequestKind,
      },
      record: (counts) =>
        ports.recordApproval(candidateId, { covered: [one], overflow: false, ...counts }),
      letterSubject: `approval:${request.requestId}`,
    });
    // Every send held back: the rest stay unclaimed for a pass the breaker allows.
    if (!go) return "held";
  }
  const rest = listed.slice(next).map((r) => r.requestId);
  if (rest.length === 0) return "done";
  // Asked once more before the overflow claims, which are taken all or nothing in one transaction:
  // a claim that fails leaves none taken. (A run that dies after they commit and before the result
  // leaves each as a stale claim, reported as outcome_unknown, never re-sent.)
  if (!(await ports.isOn(candidateId))) return "switched_off";
  const covered = await ports.claimApprovals(candidateId, rest);
  const [first] = covered;
  if (!first) return "done";
  // The reader reads at most MAX_APPROVALS_READ, so the count fits the payload's bound. If push is
  // switched off while it sends, the sender holds it back: recorded, never re-sent.
  const go = await pushOne({
    notificationId: first.notificationId,
    payload: { v: 1, kind: "approvals_waiting", more: covered.length },
    record: (counts) => ports.recordApproval(candidateId, { covered, overflow: true, ...counts }),
    letterSubject: `candidate:${candidateId}`,
  });
  return go ? "done" : "held";
}
