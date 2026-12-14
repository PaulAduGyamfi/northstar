import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  MISSING_ANSWERS_HEADING,
  MISSING_ANSWERS_INTRO,
  missingAnswerRows,
} from "../../../src/answers";
import { AppShell } from "../../../src/app-shell";
import { FilesView } from "../../../src/application-files";
import {
  blockerHeading,
  blockerLines,
  isTemporaryHold,
  retryInWords,
} from "../../../src/auto-submit-blockers";
import { leadLine, stepLines } from "../../../src/browser-saw";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { letterLine } from "../../../src/dead-letters";
import { feedDays, whenWords } from "../../../src/feed-cards";
import { HandoffsBody, handoffCards, stopReasonSummary } from "../../../src/handoffs";
import {
  cardTitle,
  detailAction,
  latestStopLine,
  nextStep,
  STATUS_WORDS,
  TimelineBody,
  timelineItems,
} from "../../../src/pipeline";
import {
  ALL_QUESTION_CODES,
  APPLY_YOURSELF_HEADING,
  APPLY_YOURSELF_HINT,
  applyByHandLink,
  applyYourselfLink,
  fallbackLink,
  hasUnsupportedNeeds,
  isWorking,
  journeySteps,
  needsLinks,
  progressLine,
  stoppedOnQuestions,
} from "../../../src/progress";
import { inQueue, mayStar, REMOVED_LINE } from "../../../src/queue-actions";
import { noCopyLine, SentBody } from "../../../src/sent";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { blockedFieldWords, QuestionsBody, questionPlace } from "../../../src/typed-answer";
import { Monogram } from "../../../src/ui";
import { NeedsYourHands } from "../../needs-your-hands";
import { ByHandCode } from "../../prefill-code";
import { ProgressBar } from "../../progress-bar";
import { PutBack, QueueActions } from "../../queue-actions";
import { RefreshWhileWorking } from "../../refresh-while-working";
import { TypedAnswerForm } from "./answers/typed-answer-form";
import { BrowserSaw } from "./browser-saw";
import { ByHandActions } from "./by-hand-actions";
import { ExtraFiles } from "./files-form";
import { PrepareAgain } from "./prepare-again";
import { PrepareNow } from "./prepare-now";
import { WhatWasSent } from "./what-was-sent";

// Asked for on every request: the timeline grows as things happen, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The stops the questions read serves: every question-related code and blocked fields.
const QUESTION_READS = ALL_QUESTION_CODES;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// One application's timeline (NS-168, DSH-006): every event about it, oldest first, in the feed's
// own sentences. Since NS-293 a turned-down application has "Prepare it again".
export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // One clock for the whole timeline, so every "2 hours ago" agrees.
  const now = new Date();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  // Only a uuid is ever put into the API path.
  const [found, health, sent] = await Promise.all([
    UUID.test(id)
      ? readApi(deps, `/applications/timeline?id=${id}`, TimelineBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
    readApi(deps, "/system/health", HealthBody),
    // What Northstar sent (NS-327); read apart, so it can fail alone.
    UUID.test(id)
      ? readApi(deps, `/applications/sent?id=${id}`, SentBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
  ]);
  if (found.kind === "signed_out") redirect("/sign-in");
  const application = found.kind === "ok" ? found.body.application : null;
  const handoffs =
    application?.status === "needs_human" ? await readApi(deps, "/handoffs", HandoffsBody) : null;
  const cards =
    handoffs?.kind === "ok"
      ? handoffCards(
          handoffs.body.items.filter((item) => item.applicationId === id),
          handoffs.body.extensionReady === true,
        )
      : [];
  const stopLine =
    application?.status === "needs_human" && cards.length === 0
      ? latestStopLine(found.kind === "ok" ? found.body.items : [])
      : null;
  const needs = application?.progress?.step === "needs_you" ? application.progress.needs : null;
  // Typed answers (NS-341) and the factual answers to add in Settings (#794) come from one read.
  const questions =
    needs && QUESTION_READS.some((code) => Object.hasOwn(needs, code))
      ? await readApi(deps, `/applications/questions?id=${id}`, QuestionsBody)
      : null;
  // Uploads the job's form asks for beside the resume and cover letter (#794 item 11), read apart
  // so it fails alone; shown only when the form has any.
  const files = application ? await readApi(deps, `/applications/files?id=${id}`, FilesView) : null;
  const links = needsLinks(needs);
  // A job Paul applies to himself (NS-393): the by-hand site's own posting (never the job's own
  // link, which may be a feed's), opened in a new tab.
  const byHand = applyByHandLink(needs, found.kind === "ok" ? found.body.byHandUrl : null);
  // A stop on questions Northstar couldn't answer (#794): the job's own posting, for Paul to send
  // it himself.
  const yourself = applyYourselfLink(needs, found.kind === "ok" ? found.body.postingUrl : null);
  // A stop with no reason the page can name still points somewhere (NS-339): Status.
  const fallback = application?.progress?.step === "needs_you" ? fallbackLink(needs) : null;
  if (fallback !== null) links.push(fallback);
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <Link href="/pipeline" className="settings-back">
        Back to Applications
      </Link>
      <div className="card">
        {found.kind === "ok" ? (
          <>
            <header className="detail-header">
              <Monogram
                name={found.body.application.company ?? found.body.application.jobTitle ?? ""}
                size="lg"
              />
              <div className="detail-header-text">
                <h1>{cardTitle(found.body.application)}</h1>
              </div>
            </header>
            {/* Its status, then what happens next in a plain sentence (NS-312). */}
            <p>
              <span className="status-label status-word">
                {found.body.application.status === "awaiting_approval" &&
                found.body.application.blocker?.stage === "approved_waiting"
                  ? "Approved, waiting"
                  : found.body.application.status === "withdrawn" &&
                      found.body.application.skipReason === "captcha"
                    ? "Skipped (CAPTCHA)"
                    : STATUS_WORDS[found.body.application.status]}
              </span>{" "}
              {handoffs
                ? null
                : nextStep(
                    found.body.application.status,
                    found.body.canPrepareAgain,
                    byHand !== null,
                    found.body.application.blocker,
                    found.body.application.skipReason,
                  )}
            </p>
            {/* Where it is right now (NS-318 slice 2b): a sentence, then the steps it goes
                through with this one marked. Nothing when the API couldn't say. */}
            {!handoffs && progressLine(found.body.application.progress) ? (
              <p>
                {progressLine(found.body.application.progress)}
                {found.body.application.progress?.step === "not_started" ? (
                  <>
                    {" "}
                    <Link href="/settings/features">Turn on preparing applications</Link>
                  </>
                ) : found.body.application.progress?.step === "not_running" ? (
                  <>
                    {" "}
                    <Link href="/health">Check Status</Link>
                  </>
                ) : null}
              </p>
            ) : null}
            {found.body.application.status === "awaiting_approval" &&
            found.body.canPrepareAgain !== true &&
            found.body.application.blocker ? (
              <section
                className={
                  isTemporaryHold(found.body.application.blocker)
                    ? "flex flex-col gap-2 rounded-(--radius-card) border border-hairline bg-surface p-4"
                    : "needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4"
                }
              >
                <h2>{blockerHeading(found.body.application.blocker)}</h2>
                <ul>
                  {blockerLines(found.body.application.blocker).map((line) => (
                    <li key={line.code}>
                      {line.text}
                      {line.link ? (
                        <>
                          {" "}
                          <Link href={line.link.href}>{line.link.label}</Link>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {retryInWords(found.body.application.blocker.retryAt, now.getTime()) ? (
                  <p className="muted">
                    {retryInWords(found.body.application.blocker.retryAt, now.getTime())}
                  </p>
                ) : null}
              </section>
            ) : null}
            {found.body.openFailures && found.body.openFailures.length > 0 ? (
              <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
                <h2>Why this stopped</h2>
                {found.body.openFailures.map((failure) => {
                  const line = letterLine(failure);
                  return (
                    <p key={failure.deadLetterId}>
                      <strong>{line.what}.</strong> {line.why}
                    </p>
                  );
                })}
                <p>
                  <Link href="/health#needs-your-attention" className="link-arrow">
                    Retry or clear it on Status
                  </Link>
                </p>
              </section>
            ) : null}
            {found.body.application.status === "needs_human" && cards.length === 0 ? (
              found.body.application.stop ? (
                <section className="needs-box flex flex-col gap-2 rounded-(--radius-card) border border-needs bg-needs-wash p-4">
                  <h2>
                    {stopReasonSummary(
                      found.body.application.stop.reason,
                      found.body.application.stop.steps,
                    )}
                  </h2>
                  <p>
                    {leadLine(
                      found.body.application.stop.reason,
                      found.body.application.stop.pressed,
                    )}
                  </p>
                  {found.body.application.stop.steps &&
                  stepLines(found.body.application.stop.reason, found.body.application.stop.steps)
                    .length > 0 ? (
                    <ol>
                      {stepLines(
                        found.body.application.stop.reason,
                        found.body.application.stop.steps,
                      ).map((line, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed order from server trace
                        <li key={i}>{line}</li>
                      ))}
                    </ol>
                  ) : null}
                </section>
              ) : (
                <p>
                  {stopLine ??
                    "Northstar did not record why this stopped. See What the browser saw below."}
                </p>
              )
            ) : null}
            {links.length > 0 || byHand ? (
              <ul className="need-links">
                {byHand ? (
                  <li>
                    <a href={byHand.href} target="_blank" rel="noopener noreferrer">
                      {byHand.label}
                    </a>
                  </li>
                ) : null}
                {/* NS-402: a one-time code the extension fills the job site's form with. */}
                {byHand ? (
                  <li>
                    <ByHandCode applicationId={id} />
                  </li>
                ) : null}
                {links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {files?.kind === "ok" && files.body.fields.length > 0 ? (
              <ExtraFiles applicationId={id} initial={files.body} />
            ) : null}
            {/* A job Paul applies to himself (NS-393 slice 2): its resume, then "I applied". */}
            {needs && Object.hasOwn(needs, "apply_by_hand") ? (
              <ByHandActions applicationId={id} />
            ) : null}
            {/* A stop on form questions (#794): the posting, the resume, then "I applied". */}
            {stoppedOnQuestions(needs) ? (
              <section>
                <h2>{APPLY_YOURSELF_HEADING}</h2>
                <p>{APPLY_YOURSELF_HINT}</p>
                {yourself ? (
                  <p>
                    <a href={yourself.href} target="_blank" rel="noopener noreferrer">
                      {yourself.label}
                    </a>
                  </p>
                ) : null}
                <ByHandActions applicationId={id} />
              </section>
            ) : null}
            {questions?.kind === "ok" && questions.body.questions.length > 0 ? (
              <section>
                <h2>Answers this job needs</h2>
                <p>
                  Review each draft or add your own answer. Save it by choosing Approve this answer.
                </p>
                <p>Where the company name goes, use {"{company}"}.</p>
                <ul className="typed-answers">
                  {questions.body.questions.map((question, i, all) => (
                    <li
                      key={`${question.fieldName}:${question.draft?.requestId ?? ""}:${question.waiting}`}
                    >
                      <TypedAnswerForm
                        key={question.choiceVersion}
                        applicationId={id}
                        question={question}
                        inline
                        place={questionPlace(i, all.length)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : questions && questions.kind !== "ok" ? (
              <Unreadable
                what="The questions for this job"
                unreachable={questions.kind === "unreachable"}
              />
            ) : null}
            {questions?.kind === "ok" && (questions.body.blockedFields?.length ?? 0) > 0 ? (
              <section>
                <h2>Other required fields</h2>
                <ul>
                  {questions.body.blockedFields?.map((field) => (
                    <li key={field.fieldName}>
                      <strong>{field.question}</strong> {blockedFieldWords(field.reason)}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {/* #794: the factual answers the form waits on, each linked to its question. */}
            {questions?.kind === "ok" && missingAnswerRows(questions.body.settings).length > 0 ? (
              <section>
                <h2>{MISSING_ANSWERS_HEADING}</h2>
                <p>{MISSING_ANSWERS_INTRO}</p>
                <ul className="need-links">
                  {missingAnswerRows(questions.body.settings).map((row) => (
                    <li key={row.href}>
                      <Link href={row.href}>{row.question}</Link>
                      {row.why ? <span className="muted"> {row.why}</span> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {cards.length === 0 &&
            needs !== null &&
            ["queued", "package_ready"].includes(application?.status ?? "") ? (
              <PrepareNow applicationId={id} />
            ) : null}
            {/* The apply-yourself section already says it for a question stop (#794). */}
            {hasUnsupportedNeeds(needs) && !stoppedOnQuestions(needs) ? (
              <p>Some steps on this form are beyond what Northstar can fill.</p>
            ) : null}
            {handoffs && handoffs.kind !== "ok" ? (
              <Unreadable
                what="The steps for this job"
                unreachable={handoffs.kind === "unreachable"}
              />
            ) : cards.length > 0 ? (
              <NeedsYourHands cards={cards} />
            ) : handoffs ? (
              <p className="muted">
                There is no open step for this job. See What the browser saw below.
              </p>
            ) : null}
            {(() => {
              // A turned-down application isn't waiting for an OK: its sentence above says so,
              // and a journey marking "Waiting for your OK" would contradict it.
              const steps =
                found.body.canPrepareAgain === true
                  ? null
                  : journeySteps(found.body.application.progress);
              const progress = found.body.application.progress;
              return steps ? (
                <>
                  {/* How far along, moving while Northstar works on it (NS-337), and the page
                      asked for again every 5 seconds meanwhile so the next step shows. */}
                  <ProgressBar progress={progress} />
                  {isWorking(progress) ? <RefreshWhileWorking /> : null}
                  <ol
                    className={isWorking(progress) ? "journey journey-working" : "journey"}
                    aria-label="Where this application is"
                  >
                    {steps.map((s) => (
                      <li
                        key={s.label}
                        className={`journey-step journey-${s.state}`}
                        aria-current={s.state === "now" ? "step" : undefined}
                      >
                        {s.label}
                        {s.state === "done" ? (
                          <span className="visually-hidden"> (done)</span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </>
              ) : null;
            })()}
            {(() => {
              // Its one main action while it waits for Paul (NS-301).
              const action = detailAction(
                found.body.application.status,
                found.body.canPrepareAgain,
                found.body.application.blocker,
              );
              return action ? (
                <p>
                  <Link href={action.href} className="primary">
                    {action.label}
                  </Link>
                </p>
              ) : null;
            })()}
            {found.body.canPrepareAgain === true ? (
              <PrepareAgain applicationId={found.body.application.applicationId} />
            ) : null}
            {/* Star it or take it out of the queue while it hasn't gone out (NS-405). */}
            {inQueue(found.body.application.status) ? (
              <QueueActions
                applicationId={found.body.application.applicationId}
                kept={found.body.application.kept === true}
                canStar={mayStar(found.body.application.status)}
              />
            ) : found.body.canPutBack === true ? (
              <PutBack applicationId={found.body.application.applicationId} line={REMOVED_LINE} />
            ) : null}
            {/* What the browser saw when Northstar's try stopped (NS-358): read only when Paul
                asks, while the application waits for his hands or was skipped for a CAPTCHA. */}
            {found.body.application.status === "needs_human" ||
            (found.body.application.status === "withdrawn" &&
              found.body.application.skipReason === "captcha") ? (
              <BrowserSaw applicationId={found.body.application.applicationId} />
            ) : null}
            {/* What went out (NS-327): the proof when Northstar sent it; when Paul sent it
                himself, that Northstar has no copy; nothing before it goes out. */}
            {sent.kind === "ok" ? (
              <WhatWasSent body={sent.body} now={now} />
            ) : sent.kind === "error" && sent.status === 404 ? (
              noCopyLine(found.body.application.status) ? (
                <section className="sent">
                  <h2>What was sent</h2>
                  <p className="muted">{noCopyLine(found.body.application.status)}</p>
                </section>
              ) : null
            ) : (
              <Unreadable what="What was sent" unreachable={sent.kind === "unreachable"} />
            )}
            <section className="detail-section">
              <h2>What happened</h2>
              {found.body.items.length === 0 ? (
                <p className="muted">Nothing has happened to it yet.</p>
              ) : (
                // By day, oldest first, with repeats folded and times in words (NS-328 slice 2).
                feedDays(
                  timelineItems(found.body.items).map((i, n) => ({ ...i, position: `${n}` })),
                  now,
                ).map((day) => (
                  <section key={day.key} className="feed-day">
                    <h3>{day.label}</h3>
                    <ul className="feed">
                      {day.cards.map((card) => (
                        <li key={card.key}>
                          <p className="feed-title">{card.title}</p>
                          {card.items.length === 1 && card.items[0] ? (
                            <p className="muted feed-when">
                              {whenWords(card.items[0].occurredAt, now)}
                            </p>
                          ) : (
                            <details>
                              <summary>Show all {card.items.length}</summary>
                              <ul className="feed">
                                {card.items.map((item) => (
                                  <li key={item.position}>
                                    <p className="feed-title">{item.line}</p>
                                    <p className="muted feed-when">
                                      {whenWords(item.occurredAt, now)}
                                    </p>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </section>
          </>
        ) : found.kind === "error" && found.status === 404 ? (
          <p className="muted">That application doesn't exist.</p>
        ) : (
          <Unreadable what="This application" unreachable={found.kind === "unreachable"} />
        )}
      </div>
    </AppShell>
  );
}
