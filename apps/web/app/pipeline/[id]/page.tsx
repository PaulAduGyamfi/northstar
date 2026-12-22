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
import { ApplicationHistory, RelatedEmail } from "../../../src/application-history";
import { ApplicationProgress } from "../../../src/application-progress";
import {
  blockerHeading,
  blockerLines,
  isTemporaryHold,
  remainingBlocker,
  retryInWords,
} from "../../../src/auto-submit-blockers";
import { leadLine, stepLines } from "../../../src/browser-saw";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { letterLine } from "../../../src/dead-letters";
import { HandoffsBody, handoffCards, safeHref, stopReasonSummary } from "../../../src/handoffs";
import { JobGrade } from "../../../src/job-grade";
import { jobPage, PRESS_SUBMIT } from "../../../src/jobs";
import { WarmPaths } from "../../../src/network";
import { DraftingBody, type Outcome, OutcomesBody, TargetsBody } from "../../../src/outreach";
import {
  detailAction,
  latestStopLine,
  nextStep,
  offersFill,
  TimelineBody,
  watchPickup,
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
  needsLinks,
  progressLine,
  stoppedOnQuestions,
} from "../../../src/progress";
import { inQueue, mayStar, REMOVED_LINE } from "../../../src/queue-actions";
import { noCopyLine, SentBody } from "../../../src/sent";
import { SESSION_COOKIE } from "../../../src/session";
import { SITE_ANSWER_HEADING, siteAnswerLines } from "../../../src/site-answer";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import {
  blockedFieldWords,
  hasPendingApproval,
  QuestionsBody,
  questionPlace,
} from "../../../src/typed-answer";
import { Monogram } from "../../../src/ui";
import { retryStatusRead } from "../../../src/visible-refresh";
import { ResumePreview } from "../../approvals/resume-preview";
import { NeedsYourHands } from "../../needs-your-hands";
import { ByHandCode } from "../../prefill-code";
import { ProgressBar } from "../../progress-bar";
import { PutBack, QueueActions } from "../../queue-actions";
import { RefreshWhileWorking } from "../../refresh-while-working";
import { WarmPathsCard } from "../../warm-paths";
import { AnswerUpdates } from "../remember-answer";
import { TypedAnswerForm } from "./answers/typed-answer-form";
import { BrowserSaw } from "./browser-saw";
import { ByHandActions } from "./by-hand-actions";
import { ExtraFiles } from "./files-form";
import { OutreachPeople } from "./outreach-people";
import { PrepareAgain } from "./prepare-again";
import { PrepareNow } from "./prepare-now";
import { WhatWasSent } from "./what-was-sent";

// An application that has ended has no one to ask for a referral (NS-531).
const ENDED = new Set(["rejected", "withdrawn"]);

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
  const working =
    found.kind === "ok" &&
    found.body.canPrepareAgain !== true &&
    (isWorking(found.body.application.progress) || found.body.application.pickup);
  const blocker = remainingBlocker(application?.blocker);
  const retryLine = retryInWords(blocker?.retryAt, now.getTime());
  const handoffs =
    application?.status === "needs_human" ? await readApi(deps, "/handoffs", HandoffsBody) : null;
  // Who Paul knows at the company (NS-531), while the application hasn't ended; read apart, so
  // it can fail alone.
  const warm =
    application?.jobId && !ENDED.has(application.status)
      ? await readApi(deps, `/network/job?id=${encodeURIComponent(application.jobId)}`, WarmPaths)
      : null;
  // The people Paul picked to write to (NS-538), read apart. Listed on an ended application too,
  // so they can still be opted out or forgotten (ADR-0085 item 3); only adding stops.
  const people = application
    ? await readApi(deps, `/outreach/targets?applicationId=${encodeURIComponent(id)}`, TargetsBody)
    : null;
  // What Paul recorded came of writing to them (slice 4c-1), read apart: a failed read shows none.
  const outcomeRead =
    people?.kind === "ok" && people.body.targets.length > 0
      ? await readApi(
          deps,
          `/outreach/outcomes?applicationId=${encodeURIComponent(id)}`,
          OutcomesBody,
        )
      : null;
  const outcomes: Record<string, Outcome[]> = {};
  if (outcomeRead?.kind === "ok") {
    for (const o of outcomeRead.body.outcomes) {
      outcomes[o.targetId] = [...(outcomes[o.targetId] ?? []), o.outcome];
    }
  }
  // Whether "Draft a note" is offered (slice 4b-4): only on an open application, and only when the
  // API says drafting is on. A failed read offers no button; nothing else depends on it.
  const drafting =
    application && people?.kind === "ok" && !ENDED.has(application.status)
      ? await readApi(deps, "/outreach/drafting", DraftingBody)
      : null;
  const cards =
    handoffs?.kind === "ok"
      ? handoffCards(
          handoffs.body.items.filter((item) => item.applicationId === id),
          handoffs.body.extensionReady === true,
          application ? [application] : [],
          handoffs.body.oneClickOn === true,
        )
      : [];
  const stopLine =
    application?.status === "needs_human" && cards.length === 0
      ? latestStopLine(found.kind === "ok" ? found.body.items : [])
      : null;
  const needs = application?.progress?.step === "needs_you" ? application.progress.needs : null;
  const canRetry =
    (application?.status === "queued" || application?.status === "package_ready") &&
    needs !== null &&
    !Object.hasOwn(needs, "apply_by_hand");
  // A missing form is a site check, not a missing answer or a submission handoff.
  const missingForm =
    canRetry &&
    ["not_a_form", "no_form", "no_apply_page"].some((code) => Object.hasOwn(needs, code));
  const posting =
    found.kind === "ok" && missingForm && found.body.postingUrl
      ? safeHref(found.body.postingUrl)
      : null;
  // Typed answers (NS-341) and the factual answers to add in Settings (#794) come from one read.
  const questions =
    needs && QUESTION_READS.some((code) => Object.hasOwn(needs, code))
      ? await readApi(deps, `/applications/questions?id=${id}`, QuestionsBody)
      : null;
  const emptyQuestions =
    questions?.kind === "ok" &&
    questions.body.questions.length === 0 &&
    !questions.body.blockedFields?.length &&
    !questions.body.settings?.length;
  // The stored stop count can lag behind a save until the next preparation run.
  // The newly read form already reflects those answers. Keep unrelated needs visible.
  const savedHere = questions?.kind === "ok" && Boolean(questions.body.saved?.length);
  const waitingForPickup = emptyQuestions && savedHere;
  const currentForm =
    questions?.kind === "ok" &&
    (emptyQuestions || savedHere || questions.body.questions.length > 0);
  const currentNeeds =
    currentForm && needs
      ? Object.fromEntries(
          Object.entries(needs).filter(
            ([code]) =>
              !QUESTION_READS.includes(code) || (code === "unmapped_required" && !emptyQuestions),
          ),
        )
      : needs;
  const progressText =
    currentNeeds && Object.keys(currentNeeds).length === 0 && currentForm
      ? null
      : progressLine(
          currentNeeds ? { step: "needs_you", needs: currentNeeds } : application?.progress,
        );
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
      <div className="card application-page">
        {found.kind === "ok" ? (
          <>
            <div className="application-overview">
              <header className="detail-header application-header">
                <Monogram
                  name={found.body.application.company ?? found.body.application.jobTitle ?? ""}
                  size="lg"
                />
                <div className="detail-header-text">
                  <h1>{found.body.application.jobTitle ?? "Untitled job"}</h1>
                  <p className="detail-header-meta">
                    {found.body.application.company ?? "Unknown company"}
                    {found.body.application.jobId && (
                      <>
                        {" · "}
                        <Link href={jobPage(found.body.application.jobId)}>See the job</Link>
                      </>
                    )}
                  </p>
                </div>
                {/* Star it or take it out of the queue while it hasn't gone out (NS-405). */}
                {inQueue(found.body.application.status) ? (
                  <QueueActions
                    applicationId={found.body.application.applicationId}
                    showKept={false}
                    kept={found.body.application.kept === true}
                    canStar={mayStar(found.body.application.status)}
                  />
                ) : found.body.canPutBack === true ? (
                  <PutBack
                    applicationId={found.body.application.applicationId}
                    line={REMOVED_LINE}
                  />
                ) : null}
              </header>
              <div className="application-fit">
                <JobGrade
                  expanded
                  score={found.body.application.fitScore}
                  band={found.body.application.fitBand}
                />
              </div>
              <ApplicationProgress
                app={found.body.application}
                hideSteps={found.body.canPrepareAgain === true}
                refreshAfterUndo={questions === null}
              />
            </div>
            {working && !found.body.application.pickup ? (
              <ProgressBar progress={found.body.application.progress} />
            ) : null}
            {working ||
            waitingForPickup ||
            (application && questions === null && watchPickup(application)) ||
            (questions?.kind === "ok" && hasPendingApproval(questions.body.questions)) ? (
              <RefreshWhileWorking />
            ) : null}
            {/* NS-531: who Paul knows at this company, while the application hasn't ended. */}
            <WarmPathsCard
              view={warm?.kind === "ok" ? warm.body : null}
              company={found.body.application.company}
            />
            {/* NS-538: the people Paul picked to write to, and adding one. */}
            {people?.kind === "ok" ? (
              <OutreachPeople
                applicationId={id}
                targets={people.body.targets}
                ended={ENDED.has(found.body.application.status)}
                canDraft={drafting?.kind === "ok" && drafting.body.on}
                outcomes={outcomes}
              />
            ) : people ? (
              <Unreadable what="The people you picked to write to" />
            ) : null}
            {!handoffs &&
            !canRetry &&
            !found.body.application.pickup &&
            !found.body.application.blocker ? (
              <p>
                {nextStep(
                  found.body.application.status,
                  found.body.canPrepareAgain,
                  byHand !== null,
                  found.body.application.blocker,
                  found.body.application.skipReason,
                )}
              </p>
            ) : null}
            {/* Where it is right now (NS-318 slice 2b): a sentence, then the steps it goes
                through with this one marked. Nothing when the API couldn't say. */}
            {!handoffs &&
            !found.body.application.pickup &&
            !found.body.application.blocker &&
            progressText ? (
              <p>
                {progressText}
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
            <AnswerUpdates key={id} watchSharedSave={emptyQuestions && !waitingForPickup}>
              {questions?.kind === "ok" && questions.body.questions.length > 0 ? (
                <section>
                  <h2>Answers this job needs</h2>
                  <p>
                    Save each answer here. Northstar will try this job again as soon as you save.
                  </p>
                  <ul className="typed-answers">
                    {questions.body.questions.map((question, i, all) => (
                      <li
                        key={`${question.fieldName}:${question.draft?.requestId ?? ""}:${question.waiting}`}
                      >
                        <TypedAnswerForm
                          key={question.confirmationVersion ?? question.choiceVersion}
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
            </AnswerUpdates>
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
            {emptyQuestions ? (
              <p role="status">
                {waitingForPickup
                  ? "Your answers are saved. Checking for an update from Northstar."
                  : "No more questions to show right now."}
              </p>
            ) : null}
            {/* A receipt has its own fixed copy. The job's current file can change
                after approval, so keep it separate from proof of submission. */}
            {sent.kind !== "ok" && found.body.application.jobId ? (
              <ResumePreview
                key={found.body.application.jobId}
                jobId={found.body.application.jobId}
                jobTitle={found.body.application.jobTitle}
                onApplicationPage
                missing="There's no resume for this job yet."
              />
            ) : null}
            {found.body.application.status === "awaiting_approval" &&
            found.body.canPrepareAgain !== true &&
            !found.body.application.pickup &&
            blocker ? (
              <section
                className={
                  isTemporaryHold(blocker)
                    ? "flex flex-col gap-2 rounded-(--radius-card) border border-hairline bg-surface p-4"
                    : "needs-box"
                }
              >
                <h2>{blockerHeading(blocker)}</h2>
                <ul>
                  {blockerLines(blocker).map((line) => (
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
                {retryLine ? <p className="muted">{retryLine}</p> : null}
              </section>
            ) : null}
            {found.body.openFailures && found.body.openFailures.length > 0 ? (
              <section className="needs-box">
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
            <RelatedEmail app={found.body.application} />
            {found.body.application.status === "needs_human" && cards.length === 0 ? (
              found.body.application.stop ? (
                <section className="needs-box">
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
            {byHand && found.kind === "ok" && found.body.copilot === true ? (
              <p className="muted">{PRESS_SUBMIT}</p>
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
                {/* NS-402: a one-time code the extension fills the job site's form with. Never on
                    a page the extension may not fill (NS-488: SmartRecruiters). */}
                {byHand && !(found.kind === "ok" && !offersFill(found.body)) ? (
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
            {!missingForm && stoppedOnQuestions(needs) && !emptyQuestions ? (
              <section>
                <h2>{APPLY_YOURSELF_HEADING}</h2>
                <p>{APPLY_YOURSELF_HINT}</p>
                {yourself ? (
                  <p>
                    <a
                      className="inline-flex min-h-(--tap) items-center"
                      href={yourself.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {yourself.label}
                    </a>
                  </p>
                ) : null}
                <ByHandActions applicationId={id} />
              </section>
            ) : null}
            {canRetry ? (
              <PrepareNow
                key={`${id}:${JSON.stringify(needs)}`}
                applicationId={id}
                answersOnPage={
                  questions?.kind === "ok" &&
                  (questions.body.questions.length > 0 || emptyQuestions)
                }
                missingForm={missingForm}
                allowManual={missingForm && stoppedOnQuestions(needs)}
                posting={posting}
              />
            ) : null}
            {/* The apply-yourself section already says it for a question stop (#794). */}
            {hasUnsupportedNeeds(needs) && !missingForm && !stoppedOnQuestions(needs) ? (
              <p>Some steps on this form are beyond what Northstar can fill.</p>
            ) : null}
            {/* What the job site answered after an unclear send (NS-562, ADR-0094): fixed
                words from the stop's code, always marked as not proof. */}
            {found.body.application.status === "needs_human" &&
            found.body.application.stop?.siteAnswer ? (
              <section aria-labelledby="site-answer">
                <h2 id="site-answer">{SITE_ANSWER_HEADING}</h2>
                {siteAnswerLines(found.body.application.stop.siteAnswer).map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </section>
            ) : null}
            {handoffs && handoffs.kind !== "ok" ? (
              <Unreadable
                what="The steps for this job"
                unreachable={handoffs.kind === "unreachable"}
              />
            ) : cards.length > 0 ? (
              <NeedsYourHands
                cards={cards}
                onApplicationPage
                browserEvidence={
                  <BrowserSaw applicationId={found.body.application.applicationId} />
                }
              />
            ) : handoffs ? (
              <p className="muted">
                There is no open step for this job. See What the browser saw below.
              </p>
            ) : null}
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
            {/* What the browser saw when Northstar's try stopped (NS-358): read only when Paul
                asks, while the application waits for his hands or was skipped for a CAPTCHA. */}
            {(found.body.application.status === "needs_human" && cards.length === 0) ||
            (found.body.application.status === "withdrawn" &&
              found.body.application.skipReason === "captcha") ? (
              <BrowserSaw applicationId={found.body.application.applicationId} />
            ) : null}
            {/* What went out (NS-327): the proof when Northstar sent it; when Paul sent it
                himself, that Northstar has no copy; nothing before it goes out. */}
            {sent.kind === "ok" ? (
              <WhatWasSent body={sent.body} now={now} jobTitle={found.body.application.jobTitle} />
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
            <ApplicationHistory items={found.body.items} now={now.getTime()} />
          </>
        ) : found.kind === "error" && found.status === 404 ? (
          <p className="muted">That application doesn't exist.</p>
        ) : (
          <>
            <Unreadable what="This application" unreachable={found.kind === "unreachable"} />
            {retryStatusRead(found) ? <RefreshWhileWorking /> : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
