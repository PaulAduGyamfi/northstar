"use client";

import { ChevronUp, ListChecks, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { hasAnswerPreview } from "../../src/answer-draft";
import { sendsFilesLine } from "../../src/application-files";
import {
  ALONE_WORDS,
  groupApproveLabel,
  groupBatch,
  groupRows,
  needLine,
  RISK_WORDS,
  riskOf,
  urgencyChip,
  urgentFirst,
} from "../../src/approval-needs";
import {
  APPROVE_MEANS,
  alsoWaiting,
  bankReviewState,
  batchItems,
  batchUndoLabel,
  cardState,
  changedAnswers,
  currentRequest,
  DECLINE_MEANS,
  DecideBody,
  EDITED_MARK,
  editableAnswers,
  editedRequestId,
  editProblem,
  editResultWords,
  firstSeen,
  focusLine,
  KIND_ICONS,
  KIND_WORDS,
  MAX_ANSWER,
  MAX_BATCH,
  MAX_REPLY_BODY,
  MAY_HAVE_APPLIED,
  mayApprove,
  nextRowIndex,
  type Outcome,
  type PackageAnswer,
  PackageBody,
  packageEditBody,
  packageEditProblem,
  packageEditResultWords,
  packageNote,
  QUEUE_EMPTY,
  QUEUE_KEYS_HINT,
  type QueueItem,
  queueKey,
  READ_ANSWER_FIRST,
  ReplyBody,
  replyLines,
  secondsLeft,
  splitRoutine,
  summarizeOutcomes,
  undoErrorWords,
  waitedFor,
  whoFor,
} from "../../src/approvals";
import { watchUndoClock } from "../../src/auto-approved";
import { SHOW_CARD_FIRST } from "../../src/career-dna-share";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { DRAFTED_LETTER, LETTER_CHANGED, SENDS_LETTER } from "../../src/cover-letter-preview";
import { GenericPackageBody, genericPreview, siteLines } from "../../src/generic-package";
import { Icon } from "../../src/icons";
import { REACH_FAILED } from "../../src/plain-words";
import { hasPlanPreview } from "../../src/prep-plan";
import { Monogram } from "../../src/ui";
import { AnswerPreview } from "./answer-preview";
import { BatchLock } from "./batch-lock";
import { CardPreview } from "./card-preview";
import { CoverLetterPreview } from "./cover-letter-preview";
import { DigestCard } from "./digest-card";
import { LaterTicks } from "./later-ticks";
import panel from "./package-answers.module.css";
import { RequestGrade } from "./request-grade";

// After "Add them and approve" on a package whose answers or letter must be read first (NS-416).
const READ_THEN_APPROVE = "Show it again and read it, then approve it.";

import { SHOW_NOTE_FIRST } from "../../src/outreach";
import { OutreachPreview } from "./outreach-preview";
import { PrepPlanPreview } from "./prep-plan-preview";
import { ResumePreview } from "./resume-preview";

// How long focus waits for an undone request to come back on the card before giving up.
const FOCUS_WAIT_MS = 5000;

// One click's decisions: undone together, inside their shared window.
type Batch = {
  key: string;
  decision: "approved" | "rejected";
  // Each decision with the request it decided, so an undo can bring that request back on the card.
  decisions: { decisionId: string; requestId: string }[];
  // The latest effectiveAt in the batch: the button lasts as long as any of it can be undone.
  effectiveAt: string;
};

// The queue's actions (APR-002, APR-003): since NS-296 one request at a time on a card (Approve,
// or "Not this one" with a reason), the rest as compact rows, and several at once behind "Decide
// several at once" (select, approve selected or all, turn down with a reason); undo each batch
// until its effectiveAt. Every action is a visible button, so it works by
// keyboard and on a phone (UX-043, UX-016 undo over confirm). Since NS-296 slice 3 the card's
// choices, undo and the rows also have keys (`queueKey`), each the same as a visible button.
export function ApprovalQueue({
  items,
  focusId = null,
  onlyApprovals = true,
}: {
  items: QueueItem[];
  // A request a notification opened (NS-204): shown on the card behind "Show it", never decided.
  focusId?: string | null;
  onlyApprovals?: boolean;
}) {
  const router = useRouter();
  // "Decide several at once" starts with nothing ticked: a notification never pre-selects (NS-296).
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  // Bring the notification's request into view on the card.
  useEffect(() => {
    if (focusId === null) return;
    document.getElementById("decision-title")?.scrollIntoView({ block: "center" });
  }, [focusId]);
  const [rejecting, setRejecting] = useState(false);
  // The request on the card, when Paul picked one from the list; and its "Not this one" reason box.
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  // The request Paul has on screen (opened on load, or by "Look at this one" / "Show it"), and
  // whether his own decision moved the card on: a request he hasn't opened never gets the card's
  // buttons under his click (`cardState`).
  // A notification's request starts unopened, so it waits behind "Show it" (NS-296 slice 3).
  const [seenId, setSeenId] = useState<string | null>(() => firstSeen(items, focusId));
  const [decidedLast, setDecidedLast] = useState(false);
  // Packages whose answers Paul has shown on the card (NS-365): one with a rule-banked answer is
  // approved on its own card only after that. Batch review checks exact locks separately.
  const [answersShown, setAnswersShown] = useState<ReadonlySet<string>>(() => new Set());
  // Packages whose drafted cover letter Paul has shown on the card (NS-390 slice 3).
  const [lettersShown, setLettersShown] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Batches still inside their undo window, newest first.
  const [batches, setBatches] = useState<Batch[]>([]);
  const [now, setNow] = useState(() => Date.now());
  // Requests Paul decided here and hasn't undone: off the card at once, before the list reloads, so
  // a second press can't land on a request that's already decided.
  const [decidedIds, setDecidedIds] = useState<ReadonlySet<string>>(() => new Set());
  // Where keyboard focus goes once the page shows it (NS-296 slice 3): the next card's "Show it" or
  // the empty line after a decision, the reason box, or a request's heading once it's on the card.
  const [focusTarget, setFocusTarget] = useState<
    "next" | "reason" | { title: string; until: number } | null
  >(null);

  const open = batches.filter((b) => secondsLeft(b.effectiveAt, now) > 0);
  const counting = open.length > 0;
  useEffect(() => watchUndoClock(counting, setNow), [counting]);
  // The writers can see approvals only once their undo window has closed.
  const effective = batches.filter(
    (b) => b.decision === "approved" && secondsLeft(b.effectiveAt, now) === 0,
  ).length;
  useEffect(() => {
    if (effective > 0) router.refresh();
  }, [effective, router]);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // `batch`: cards chosen together from a list (NS-419), so the server runs every approve-alone
  // check even when only one is sent.
  async function decide(
    ids: string[],
    decision: "approve" | "reject",
    reason?: string,
    batch = false,
  ) {
    setBusy(true);
    setError(null);
    setMessage(null);
    const outcomes: Outcome[] = [];
    try {
      // "Approve all" over a long queue goes in batches the API accepts. On any failure it stops,
      // and what was already decided is still shown with its undo.
      for (let i = 0; i < ids.length; i += MAX_BATCH) {
        const res = await apiFetch("/api/approvals/decide", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            requestIds: ids.slice(i, i + MAX_BATCH),
            decision,
            ...(reason === undefined ? {} : { reason }),
            ...(batch ? { batch: true } : {}),
          }),
        });
        if (res.status === 401) {
          setError("You've been signed out. Sign in again; nothing more was decided.");
          break;
        }
        const body = DecideBody.safeParse(await res.json().catch(() => null));
        if (!res.ok || !body.success) {
          setError(
            res.status === 400 && decision === "reject"
              ? "Add a reason, then choose it again."
              : "That didn't go through. Nothing more was decided.",
          );
          break;
        }
        outcomes.push(...body.data.outcomes);
      }
    } catch (error) {
      setError(isTimeout(error) ? TIMED_OUT_MESSAGE : `${REACH_FAILED} Nothing more was decided.`);
    } finally {
      const decided = outcomes.flatMap((o) =>
        o.outcome === "approved" || o.outcome === "rejected" ? [o] : [],
      );
      if (outcomes.length > 0) setMessage(summarizeOutcomes(outcomes));
      if (decided.length > 0) {
        const last = decided
          .map((d) => d.effectiveAt)
          .sort()
          .at(-1) as string;
        const batch: Batch = {
          key: decided[0]?.decisionId as string,
          decision: decision === "approve" ? "approved" : "rejected",
          decisions: decided.map((d) => ({ decisionId: d.decisionId, requestId: d.requestId })),
          effectiveAt: last,
        };
        setBatches((b) => [batch, ...b]);
        setDecidedIds((s) => new Set([...s, ...decided.map((d) => d.requestId)]));
        setFocusTarget("next");
        setSelected(new Set());
        setRejecting(false);
        setDeclining(false);
        setDecidedLast(true);
        // Deciding the request a notification opened ends that visit: drop `?request=`, so the page
        // doesn't then say the notification's request isn't waiting any more (NS-296).
        if (focusId !== null && decided.some((d) => d.requestId === focusId)) {
          router.replace("/approvals");
        } else {
          router.refresh();
        }
      }
      setNow(Date.now());
      setBusy(false);
    }
  }

  async function undo(batch: Batch) {
    setBusy(true);
    setError(null);
    let undone = 0;
    let failure: string | null = null;
    const left: Batch["decisions"] = [];
    const restored: string[] = [];
    try {
      for (const [index, { decisionId, requestId }] of batch.decisions.entries()) {
        const res = await apiFetch("/api/approvals/undo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decisionId }),
        });
        if (res.ok) {
          undone++;
          restored.push(requestId);
          continue;
        }
        const body: unknown = await res.json().catch(() => null);
        failure = undoErrorWords(res.status, (body as { error?: unknown } | null)?.error);
        // Signed out or a server error: keep the rest so Paul can try again inside the window.
        if (res.status === 401 || res.status >= 500) {
          left.push(...batch.decisions.slice(index));
          break;
        }
      }
    } catch (error) {
      failure = isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED;
      left.push(...batch.decisions.filter((d) => !restored.includes(d.requestId)));
    } finally {
      setBatches((bs) =>
        bs.flatMap((b) =>
          b.key !== batch.key ? [b] : left.length > 0 ? [{ ...b, decisions: left }] : [],
        ),
      );
      if (restored.length > 0) {
        // The first request undone comes back on the card, open, with focus on its heading.
        const back = restored[0] as string;
        setDecidedIds((s) => new Set([...s].filter((id) => !restored.includes(id))));
        setChosenId(back);
        setSeenId(back);
        setDecidedLast(false);
        setDeclining(false);
        setFocusTarget({ title: back, until: Date.now() + FOCUS_WAIT_MS });
      }
      if (undone > 0) {
        setMessage(`Undone ${undone}. ${undone === 1 ? "It's" : "They're"} back in your list.`);
        router.refresh();
      }
      if (failure) setError(failure);
      setBusy(false);
    }
  }

  // What still waits: the list less what Paul just decided here.
  const live = items.filter((i) => !decidedIds.has(i.requestId));
  const notificationLine = focusLine(live, focusId);
  // The API rechecks every lock and existing restriction at decision time.
  const batchable = batchItems(live);
  const ids = batchable.map((i) => i.requestId);
  const chosen = ids.filter((id) => selected.has(id));
  // Everyday items go on the digest card (NS-353); the rest is one decision at a time (NS-296
  // slice 2): the card, then compact rows.
  const { oneByOne, digest } = splitRoutine(live, chosenId, focusId);
  // The most urgent card takes the card first (NS-421); with none urgent, the same as before.
  const current = currentRequest(urgentFirst(oneByOne), chosenId, focusId);
  const bankReview = current ? bankReviewState(current, answersShown.has(current.requestId)) : null;
  const currentChip = current ? urgencyChip(current, now) : null;
  const rest = oneByOne.filter((i) => i !== current);
  const card = current
    ? cardState(current.requestId, seenId, decidedLast, current.requestId === focusId)
    : null;
  // Opens a request on the card: its choices show only after this, with focus on its heading.
  const open_ = (id: string) => {
    setChosenId(id);
    setSeenId(id);
    setDecidedLast(false);
    setDeclining(false);
    setFocusTarget({ title: id, until: Date.now() + FOCUS_WAIT_MS });
  };
  const decline = () => {
    setDeclining(true);
    setFocusTarget("reason");
  };

  // Move focus once its target is on the page. A heading waits until its request is on the card
  // (after an undo, the list may reload first).
  useEffect(() => {
    if (focusTarget === null) return;
    let target: HTMLElement | null;
    if (focusTarget === "next") {
      target = document.getElementById("show-next") ?? document.getElementById("queue-empty");
    } else if (focusTarget === "reason") {
      target = document.getElementById("decline-reason");
    } else if (current?.requestId === focusTarget.title && card?.kind === "deciding") {
      target = document.getElementById("decision-title");
    } else {
      // Waiting for the request to come back on the card; give up after a while (closed meanwhile,
      // or the reload failed), so focus never jumps there later on its own.
      if (Date.now() > focusTarget.until) setFocusTarget(null);
      return;
    }
    target?.focus();
    setFocusTarget(null);
  });

  // The keys (NS-296 slice 3): one listener on the page for as long as the Queue is shown. The
  // handler is refreshed every render, so it always sees the current card; `queueKey` decides.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    // The Review page also holds unrelated site actions. A key there must never decide a package.
    if (target?.closest("#application-steps, header.top-bar, .verification-panel")) return;
    const action = queueKey(
      {
        key: event.key,
        typing:
          target !== null &&
          (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable),
        inBatch: target?.closest(".queue-batch") != null,
        onCard: target?.closest(".decision-card") != null,
        onRow: target?.closest(".queue-rest:not(.digest-rows)") != null,
        repeat: event.repeat,
        isComposing: event.isComposing,
        modified: event.ctrlKey || event.metaKey || event.altKey,
      },
      {
        busy,
        card: card?.kind ?? null,
        declining,
        unopenedNotification:
          current !== null && current.requestId === focusId && seenId !== focusId,
        canUndo: open.length > 0,
        rows: rest.length,
      },
    );
    if (action === null) return;
    event.preventDefault();
    if (action === "approve" && current && mayApprove(current, answersShown, lettersShown))
      void decide([current.requestId], "approve");
    else if (action === "decline") decline();
    else if (action === "undo" && open[0]) void undo(open[0]);
    else if (action === "next_row" || action === "previous_row") {
      const rows = [
        ...document.querySelectorAll<HTMLElement>(".queue-rest:not(.digest-rows) button"),
      ];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      const row = rows[nextRowIndex(at, rows.length, action)];
      row?.focus();
      // Centered, so a phone's nav bar at the bottom never covers the row focus landed on.
      row?.scrollIntoView({ block: "center" });
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey.current(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  return (
    <>
      {live.length > 0 ? (
        <div className="page-title">
          <h2>Approvals</h2>
          <span className="badge" data-tone="info">
            {live.length} waiting
          </span>
        </div>
      ) : null}
      {live.length > 0 ? (
        <p className="muted">
          These items wait for your OK. You can undo a choice for two minutes.
        </p>
      ) : null}
      {live.length > 0 && notificationLine !== null ? (
        <p className="muted" role="status">
          {notificationLine}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {open.length > 0 ? (
        <p>
          {open.map((b) => (
            <button
              key={b.key}
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void undo(b)}
            >
              {batchUndoLabel(b.decision, b.decisions.length, secondsLeft(b.effectiveAt, now))}
            </button>
          ))}
        </p>
      ) : null}
      {live.length === 0 && !onlyApprovals ? (
        <p className="muted" role="status" id="queue-empty" tabIndex={-1}>
          {notificationLine ?? "No approvals pending."}
        </p>
      ) : live.length === 0 ? (
        // Nothing waits (or Paul just decided the last one): calm, and focusable after a decision.
        <div className="empty-state">
          <span className="icon-chip" data-tone="good">
            <Icon name="check" />
          </span>
          <p className="muted empty-line" role="status" id="queue-empty" tabIndex={-1}>
            {decidedLast ? QUEUE_EMPTY : (notificationLine ?? QUEUE_EMPTY)}
          </p>
        </div>
      ) : null}
      <DigestCard
        items={digest}
        now={now}
        busy={busy}
        onOpen={open_}
        onDecide={(ids, decision, reason) => void decide(ids, decision, reason)}
      />
      {current && card?.kind === "next" ? (
        <section className="decision-card" aria-labelledby="decision-title">
          {card.line ? <p className="muted">{card.line}</p> : null}
          <div className="decision-head">
            {current.company ? (
              <Monogram name={current.company} />
            ) : (
              <span className="icon-chip">
                <Icon name={KIND_ICONS[current.kind]} />
              </span>
            )}
            <h2 id="decision-title" tabIndex={-1}>
              Next up: {KIND_WORDS[current.kind]}
            </h2>
            <RequestGrade item={current} />
          </div>
          {whoFor(current) ? <p className="who-for">For {whoFor(current)}</p> : null}
          <div className="decision-actions">
            <button
              id="show-next"
              type="button"
              className="secondary"
              onClick={() => open_(current.requestId)}
            >
              Show it
            </button>
          </div>
        </section>
      ) : current ? (
        <section
          className="decision-card"
          id={`request-${current.requestId}`}
          aria-current={current.requestId === focusId ? "true" : undefined}
          aria-labelledby="decision-title"
        >
          <div className="decision-head">
            {current.company ? (
              <Monogram name={current.company} />
            ) : (
              <span className="icon-chip">
                <Icon name={KIND_ICONS[current.kind]} />
              </span>
            )}
            <div>
              <p className="muted decision-wait">
                {current.requestId === focusId ? "From your notification · " : ""}Waiting{" "}
                {waitedFor(current.requestedAt, now)}
                {current.edited ? ` · ${EDITED_MARK}` : ""}
              </p>
              <h2 id="decision-title" tabIndex={-1}>
                {KIND_WORDS[current.kind]}
              </h2>
            </div>
            <RequestGrade item={current} />
          </div>
          {whoFor(current) ? <p className="who-for">For {whoFor(current)}</p> : null}
          {/* Why it needs Paul and how much is at stake (NS-419), in words. */}
          {needLine(current) ? (
            <p className="who-for">
              <span className="badge">{RISK_WORDS[riskOf(current)]}</span> {needLine(current)}
            </p>
          ) : null}
          {/* Why it is urgent (NS-421), in words. */}
          {currentChip ? (
            <p className="who-for">
              <span className="badge">{currentChip}</span>
            </p>
          ) : null}
          {current.site
            ? siteLines(current.site).map((line) => (
                <p key={line} className="who-for">
                  {line}
                </p>
              ))
            : null}
          <p className="approve-means">{APPROVE_MEANS[current.kind]}</p>
          {bankReview ? (
            <aside className="who-for" aria-label="Answer bank review">
              <span className="badge">{bankReview.badge}</span>{" "}
              <span role="status">{bankReview.status}</span>
              <p>{bankReview.detail}</p>
            </aside>
          ) : null}
          {current.kind === "answer" && !answersShown.has(current.requestId) ? (
            <p className="who-for">{READ_ANSWER_FIRST}</p>
          ) : null}
          {current.kind === "career_dna_publish" && !answersShown.has(current.requestId) ? (
            <p className="who-for">{SHOW_CARD_FIRST}</p>
          ) : null}
          {current.kind === "outreach" && !answersShown.has(current.requestId) ? (
            <p className="who-for">{SHOW_NOTE_FIRST}</p>
          ) : null}
          {current.coverLetter === "current" ? (
            <p className="who-for">{current.coverLetterDrafted ? DRAFTED_LETTER : SENDS_LETTER}</p>
          ) : null}
          {current.coverLetter === "changed" ? <p className="who-for">{LETTER_CHANGED}</p> : null}
          {(current.extraFiles ?? []).length > 0 ? (
            <p className="who-for">{sendsFilesLine(current.extraFiles ?? [])}</p>
          ) : null}
          {current.byHandOffered ? <p className="who-for">{MAY_HAVE_APPLIED}</p> : null}
          <RequestDetails
            item={current}
            onEdited={(newId, words, approve) => {
              open_(newId);
              setMessage(words);
              // "Add them and approve" (NS-416): Paul's own approval of the edited request, through
              // the same decide as the card's Approve, so the server's checks and the undo hold.
              // A package whose answers or letter must be read first waits for that on its new card:
              // the server keeps its read marks by request, so the edit has none yet.
              if (approve === true && !current.readAnswersFirst && !current.coverLetter)
                // decide refreshes only when something was decided: refresh anyway, so a refusal
                // still shows the edited request the tick filed.
                void decide([newId], "approve").then(() => router.refresh());
              else if (approve === true) setMessage(`${words} ${READ_THEN_APPROVE}`);
            }}
            onAnswersShown={(id) => setAnswersShown((was) => new Set(was).add(id))}
            onLetterShown={(id) => setLettersShown((was) => new Set(was).add(id))}
          />
          {declining ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                void decide([current.requestId], "reject", reason);
              }}
            >
              <label htmlFor="decline-reason">Why not this one? A few words is enough.</label>
              <p id="decline-reason-means" className="muted">
                {DECLINE_MEANS}
              </p>
              <input
                id="decline-reason"
                name="reason"
                className="field"
                maxLength={500}
                required
                aria-describedby="decline-reason-means"
              />
              <div className="decision-actions">
                <button type="submit" className="primary" disabled={busy}>
                  Not this one
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setDeclining(false);
                    setFocusTarget({ title: current.requestId, until: Date.now() + FOCUS_WAIT_MS });
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="decision-actions">
              <button
                type="button"
                className="primary"
                disabled={busy || !mayApprove(current, answersShown, lettersShown)}
                onClick={() => void decide([current.requestId], "approve")}
              >
                <Icon name="check" />
                Approve
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={decline}>
                Not this one
              </button>
            </div>
          )}
        </section>
      ) : null}
      {/* Said only while the card's choices are on screen, the one place the keys decide. */}
      {card?.kind === "deciding" ? <p className="muted queue-keys">{QUEUE_KEYS_HINT}</p> : null}
      {rest.length > 0 ? (
        <>
          <h2 className="queue-rest-title">{alsoWaiting(rest.length)}</h2>
          {/* Grouped by why each needs Paul, riskiest first (NS-419). */}
          {groupRows(rest).map((group) => {
            const { approvable, alone } = groupBatch(group.items);
            const aloneIds = new Set(alone.map((i) => i.requestId));
            return (
              <section key={group.key} aria-label={group.title}>
                <h3 className="queue-rest-title">{group.title}</h3>
                {approvable.length > 0 ? (
                  <p>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        void decide(
                          approvable.map((i) => i.requestId),
                          "approve",
                          undefined,
                          true,
                        )
                      }
                    >
                      {groupApproveLabel(approvable.length)}
                    </button>
                  </p>
                ) : null}
                <ul className="queue-rest">
                  {group.items.map((item) => (
                    <li key={item.requestId} className="queue-row">
                      <span className="icon-chip">
                        <Icon name={KIND_ICONS[item.kind]} />
                      </span>
                      <span className="queue-rest-text">
                        <strong>{KIND_WORDS[item.kind]}</strong>
                        {whoFor(item) ? <> for {whoFor(item)}</> : null}{" "}
                        <RequestGrade item={item} />{" "}
                        <span className="muted">waiting {waitedFor(item.requestedAt, now)}</span>
                        {item.edited ? <span className="muted"> · {EDITED_MARK}</span> : null}{" "}
                        <span className="badge">{RISK_WORDS[riskOf(item)]}</span>
                        {item.verifiedForBatch ? (
                          <span className="badge">Verified answers</span>
                        ) : null}
                        {urgencyChip(item, now) ? (
                          <>
                            {" "}
                            <span className="badge">{urgencyChip(item, now)}</span>
                          </>
                        ) : null}
                        {aloneIds.has(item.requestId) ? (
                          <span className="muted"> · {ALONE_WORDS}</span>
                        ) : null}
                      </span>
                      <button type="button" className="quiet" onClick={() => open_(item.requestId)}>
                        Look at this one
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      ) : null}
      {/* Several at once stays available, out of the way: the same selection, approve and
          reject-with-a-reason as before (APR-002). */}
      {live.length > 1 ? (
        <details className="fold queue-batch">
          <summary>Decide several at once</summary>
          <p className="muted">
            {batchable.length} {batchable.length === 1 ? "item" : "items"} can be reviewed together.
          </p>
          {live.some((item) => item.readAnswersFirst === true && !item.verifiedForBatch) ? (
            <p className="muted">
              Applications with answers saved by a rule are not in this list unless you verified
              every matching answer. Open an application and choose Show the answers to check them.
            </p>
          ) : null}
          {batchable.length === 0 ? <p>Open an item above to review it on its own.</p> : null}
          <ul className="switch-list">
            {batchable.map((item) => (
              <li key={item.requestId}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.has(item.requestId)}
                    onChange={() => toggle(item.requestId)}
                  />{" "}
                  <strong>{KIND_WORDS[item.kind]}</strong>{" "}
                  {whoFor(item) ? <>for {whoFor(item)} </> : null}
                  <RequestGrade item={item} />{" "}
                  {item.verifiedForBatch ? <span className="badge">Verified answers</span> : null}
                  <span className="muted">waiting {waitedFor(item.requestedAt, now)}</span>
                </label>
              </li>
            ))}
          </ul>
          {rejecting ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                void decide(chosen, "reject", reason);
              }}
            >
              <label htmlFor="reject-reason">
                Why not {chosen.length === 1 ? "this one" : "these"}?
              </label>
              <p id="reject-reason-means" className="muted">
                {DECLINE_MEANS}
              </p>
              <input
                id="reject-reason"
                name="reason"
                className="field"
                maxLength={500}
                required
                aria-describedby="reject-reason-means"
              />
              <button type="submit" className="secondary" disabled={busy || chosen.length === 0}>
                Turn down {chosen.length}
              </button>{" "}
              <button type="button" className="secondary" onClick={() => setRejecting(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <p>
              <button
                type="button"
                className="secondary"
                disabled={busy || chosen.length === 0}
                onClick={() => void decide(chosen, "approve", undefined, true)}
              >
                Approve selected ({chosen.length})
              </button>{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void decide(ids, "approve", undefined, true)}
              >
                Approve all ({ids.length})
              </button>{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy || chosen.length === 0}
                onClick={() => setRejecting(true)}
              >
                Turn down selected…
              </button>
            </p>
          )}
        </details>
      ) : null}
    </>
  );
}

// What can be read about one request before deciding, by kind; nothing for a kind with no view.
type PreviewProps = {
  requestId: string;
  isEdited: boolean;
  // Paul saved an edit: the new request's id and the words saying so.
  onEdited: (newId: string, words: string, approve?: boolean) => void;
};

function RequestDetails({
  item,
  onEdited,
  onAnswersShown,
  onLetterShown,
}: {
  item: QueueItem;
  onEdited: (newId: string, words: string, approve?: boolean) => void;
  // A package's answers came on screen (NS-365).
  onAnswersShown: (requestId: string) => void;
  // A package's cover letter came on screen (NS-390 slice 3).
  onLetterShown: (requestId: string) => void;
}) {
  if (item.kind === "email_reply") {
    return (
      <ReplyPreview
        key={item.requestId}
        requestId={item.requestId}
        isEdited={item.edited}
        onEdited={onEdited}
      />
    );
  }
  if (item.kind === "application_package") {
    // The resume it sends first (NS-318), then its answers.
    return (
      <>
        <ResumePreview
          key={`resume-${item.requestId}`}
          requestId={item.requestId}
          jobTitle={item.jobTitle}
        />
        <p className="muted">
          Open the resume to review lines and added skills.{" "}
          <a href="/settings/resume">Manage base resumes</a>
        </p>
        {!item.coverLetter && (
          <p className="muted">
            No cover letter attached. Northstar can draft one if the form calls for a letter file.{" "}
            <a href="/settings/cover-letter">Review letter settings</a>
          </p>
        )}
        {item.coverLetter ? (
          <CoverLetterPreview
            key={`letter-${item.requestId}`}
            requestId={item.requestId}
            onShown={() => onLetterShown(item.requestId)}
          />
        ) : null}
        <PackagePreview
          key={item.requestId}
          requestId={item.requestId}
          isEdited={item.edited}
          onEdited={onEdited}
          onShown={() => onAnswersShown(item.requestId)}
        />
      </>
    );
  }
  if (hasPlanPreview(item.kind))
    return <PrepPlanPreview key={item.requestId} requestId={item.requestId} />;
  if (item.kind === "career_dna_publish")
    return (
      <CardPreview
        key={item.requestId}
        requestId={item.requestId}
        onShown={() => onAnswersShown(item.requestId)}
      />
    );
  if (item.kind === "outreach")
    return (
      <OutreachPreview
        key={item.requestId}
        requestId={item.requestId}
        onShown={() => onAnswersShown(item.requestId)}
      />
    );
  if (hasAnswerPreview(item.kind))
    return (
      <AnswerPreview
        key={item.requestId}
        requestId={item.requestId}
        onEdited={onEdited}
        onShown={() => onAnswersShown(item.requestId)}
      />
    );
  return null;
}

// "Show the reply" for one email reply (NS-237): fetched only when Paul asks, shown as plain text.
// Since NS-203 slice 2 it also has "Edit": Paul changes the body, and saving files the edit with
// the Gate (POST /approvals/edit-reply), which withdraws this request and files the edited one.
function ReplyPreview({ requestId, isEdited, onEdited }: PreviewProps) {
  const router = useRouter();
  const [reply, setReply] = useState<ReplyBody | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function show() {
    setError(null);
    try {
      const res = await apiFetch(`/api/approvals/reply?requestId=${encodeURIComponent(requestId)}`);
      if (res.status === 404) {
        setError("No draft is stored for this reply. Reject it to clear it.");
        return;
      }
      const parsed = res.ok ? ReplyBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError("The reply couldn't be read. Try again.");
        return;
      }
      setReply(parsed.data);
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }
  async function save(original: string, edited: string) {
    // Checked here first, so an empty or unchanged body never reaches the Gate.
    const problem = editProblem(original, edited);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/approvals/edit-reply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId, body: edited }),
      });
      const answer: unknown = await res.json().catch(() => null);
      const code =
        answer !== null && typeof answer === "object" && "error" in answer
          ? answer.error
          : undefined;
      const words = editResultWords(res.status, code);
      // Saved: the card follows the edited request (NS-296), with the saved line in the queue's
      // own message, since this view goes with the old request.
      const newId = res.ok ? editedRequestId(answer) : null;
      if (newId !== null) {
        onEdited(newId, words);
        router.refresh();
        return;
      }
      setError(words);
      // Already gone (a second click): this request is no longer the waiting one, so the queue
      // reloads.
      if (res.ok || code === "not_pending") {
        setDraft(null);
        setReply(null);
        router.refresh();
      }
    } catch (e) {
      setError(isTimeout(e) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar.");
    } finally {
      setSaving(false);
    }
  }
  if (reply !== null && draft !== null) {
    return (
      <div className="muted">
        <label>
          Edit the reply&apos;s text (the recipient, subject and cited items stay as they are)
          <textarea
            value={draft}
            maxLength={MAX_REPLY_BODY}
            rows={8}
            className="full-width"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="preview-actions">
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => void save(reply.body, draft)}
          >
            Save the edit
          </button>
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
          {error ? <span role="status">{error}</span> : null}
        </div>
      </div>
    );
  }
  if (reply !== null) {
    const lines = replyLines(reply, isEdited);
    return (
      <div className="muted">
        {lines.map((line, i) => (
          // Lines are in a fixed order and never reorder, so the index is a stable key.
          // pre-wrap keeps the body's line breaks, so Paul reads it laid out as it will be written.
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, see above
          <p key={i} className="pre-wrap">
            {line}
          </p>
        ))}
        <div className="preview-actions">
          <button type="button" className="secondary" onClick={() => setReply(null)}>
            Hide the reply
          </button>
          <button type="button" className="secondary" onClick={() => setDraft(reply.body)}>
            Edit
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" onClick={() => void show()}>
        Show the reply
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}

// "Show the answers" for one application package (NS-203 slice 5): fetched only when Paul asks,
// shown as plain text. "Edit" lets him change text answers; saving files the edit with the Gate
// (POST /approvals/edit-package), which withdraws this request and files the edited package, every
// answer then counting as new. Choice answers and the contact, resume and posting stay as filed.
function PackagePreview({
  requestId,
  isEdited,
  onEdited,
  onShown,
}: PreviewProps & { onShown: () => void }) {
  const router = useRouter();
  const [answers, setAnswers] = useState<PackageAnswer[] | null>(null);
  // An any-career-site application's view (NS-336): read when the request has no ready-made
  // package. It has no Edit.
  const [generic, setGeneric] = useState<GenericPackageBody | null>(null);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Replacing the disclosure or the editor must not drop keyboard focus to the page.
  const action = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const mode = drafts ? "edit" : answers || generic ? "open" : "closed";
  const previous = useRef(mode);
  useEffect(() => {
    if (previous.current === mode) return;
    previous.current = mode;
    // A slow response must leave focus alone if the user has moved on.
    if (document.activeElement === document.body) (editor.current ?? action.current)?.focus();
  }, [mode]);

  async function show() {
    setError(null);
    try {
      const res = await apiFetch(
        `/api/approvals/package?requestId=${encodeURIComponent(requestId)}`,
      );
      if (res.status === 404) {
        await showGeneric();
        return;
      }
      const parsed = res.ok ? PackageBody.safeParse(await res.json()) : null;
      if (!parsed?.success) {
        setError("The answers couldn't be read. Try again.");
        return;
      }
      setAnswers(parsed.data.answers);
      onShown();
    } catch (e) {
      setError(isTimeout(e) ? "No answer in time. Try again." : "Couldn't reach Northstar.");
    }
  }
  // No ready-made package: an any-career-site application's view, or nothing saved at all.
  async function showGeneric() {
    const res = await apiFetch(
      `/api/approvals/generic-package?requestId=${encodeURIComponent(requestId)}`,
    );
    if (res.status === 404) {
      setError("This application's answers weren't saved. Reject it to clear it.");
      return;
    }
    const parsed = res.ok ? GenericPackageBody.safeParse(await res.json()) : null;
    if (!parsed?.success) {
      setError("The answers couldn't be read. Try again.");
      return;
    }
    setGeneric(parsed.data);
    onShown();
  }
  async function save(original: PackageAnswer[], edited: ReadonlyMap<string, string>) {
    // Checked here first, so an empty or unchanged edit never reaches the Gate.
    const changed = changedAnswers(original, edited);
    const problem = packageEditProblem(changed);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/approvals/edit-package", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: packageEditBody(requestId, changed),
      });
      const answer: unknown = await res.json().catch(() => null);
      const code =
        answer !== null && typeof answer === "object" && "error" in answer
          ? answer.error
          : undefined;
      const words = packageEditResultWords(res.status, code);
      // Saved: the card follows the edited request (NS-296), as for a reply.
      const newId = res.ok ? editedRequestId(answer) : null;
      if (newId !== null) {
        onEdited(newId, words);
        router.refresh();
        return;
      }
      setError(words);
      // Already gone (a second click): the queue reloads.
      if (res.ok || code === "not_pending") {
        setDrafts(null);
        setAnswers(null);
        router.refresh();
      }
    } catch (e) {
      setError(isTimeout(e) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar.");
    } finally {
      setSaving(false);
    }
  }
  if (answers && drafts) {
    return (
      <section className={panel.panel} aria-label="Edit application answers">
        <h3 className={panel.title}>Edit answers</h3>
        <p className={panel.note}>
          Only text answers can change here. Choices, contact details and your resume stay the same.
        </p>
        {editableAnswers(answers).map((a, i) => (
          <label key={a.fieldName} className={panel.editor}>
            {a.label}
            <textarea
              ref={i === 0 ? editor : undefined}
              value={drafts.get(a.fieldName) ?? a.value}
              maxLength={MAX_ANSWER}
              rows={4}
              className="field"
              onChange={(e) => setDrafts(new Map(drafts).set(a.fieldName, e.target.value))}
            />
          </label>
        ))}
        <div className={panel.footer}>
          <div className="preview-actions">
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => void save(answers, drafts)}
            >
              Save the edit
            </button>
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => {
                setDrafts(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
          {error ? (
            <p role="status" className="error">
              {error}
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  if (answers || generic) {
    const site = generic && genericPreview(generic);
    const note = answers && packageNote(answers, isEdited);
    const canEdit = answers?.some((a) => a.editable);
    // Keep form labels and values separate. Either can contain punctuation or newlines.
    const rows = answers ?? site?.fields ?? [];
    return (
      <section className={panel.panel} aria-label="Application answers">
        <div className={panel.bar}>
          <h3 className={panel.title}>
            <ListChecks aria-hidden="true" size={20} />
            Answers <span>{rows.length}</span>
          </h3>
          <div className="preview-actions">
            <button
              ref={action}
              type="button"
              className="secondary"
              aria-expanded="true"
              aria-label="Hide the answers"
              onClick={() => {
                setAnswers(null);
                setGeneric(null);
                setError(null);
              }}
            >
              <ChevronUp aria-hidden="true" size={17} />
              <span>
                Hide<span className={panel.extra}> the answers</span>
              </span>
            </button>
            {canEdit && (
              <button type="button" className="secondary" onClick={() => setDrafts(new Map())}>
                <Pencil aria-hidden="true" size={15} />
                Edit
              </button>
            )}
          </div>
        </div>
        {note && <p className={panel.note}>{note}</p>}
        {site && (
          <div className={panel.notice}>
            {site.intro.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <dl className={panel.list}>
            {rows.map((row, index) => {
              const field = answers?.[index];
              const lock = field?.lock;
              return (
                // The site's fields are fixed for the lifetime of this request. Labels may repeat.
                <div key={field?.fieldName ?? index}>
                  <dt>{row.label}</dt>
                  <dd className={panel.answer}>
                    <span className={panel.value}>{row.value}</span>
                    {field?.editable === false && (
                      <span className={panel.choice}>Read-only choice</span>
                    )}
                  </dd>
                  {lock && (
                    <dd className={panel.batch}>
                      <BatchLock key={lock.revision} lock={lock} onChange={show} />
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
        )}
        {site && site.later.length > 0 && (
          <div className={panel.notice}>
            <h4>May also be used on later pages</h4>
            <ul>
              {site.later.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed order, values may repeat
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        {site && <LaterTicks requestId={requestId} onEdited={onEdited} />}
        {error && (
          <p className="error" role="status">
            {error}
          </p>
        )}
      </section>
    );
  }
  return (
    <div className="preview-actions">
      <button ref={action} type="button" className="secondary" onClick={() => void show()}>
        Show the answers
      </button>
      {error ? <span role="status">{error}</span> : null}
    </div>
  );
}
