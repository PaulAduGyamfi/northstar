import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { GoogleBody } from "../../src/google-connect";
import { Icon } from "../../src/icons";
import {
  applicationTitle,
  type GradeView,
  INBOX_EMPTY,
  INBOX_INTRO,
  InboxBody,
  LinkTargetsBody,
  originBadge,
  PROPOSALS_INTRO,
  PROPOSALS_TITLE,
  ProposalsBody,
  proposalRows,
  queuedRows,
  statusWord,
  threadRows,
} from "../../src/inbox";
import { JobGrade } from "../../src/job-grade";
import { LoopsBody } from "../../src/loops";
import { SectionNav } from "../../src/section-nav";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { Monogram } from "../../src/ui";
import { WaitingWrites } from "../../src/waiting-writes";
import { GoogleAccess } from "./google-access";
import styles from "./inbox.module.css";
import { ProposalActions } from "./proposal-actions";
import { QueueActions } from "./queue-actions";
import { RegradeControl } from "./regrade-control";

// Asked for on every request: mail is linked as it arrives, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The unified job inbox (NS-165, INB-006): Paul's linked job-mail threads by application, and the
// threads waiting for him to link, each with Link and Dismiss (NS-262). Signed out redirects to
// sign-in; nothing renders without his session. Each thread opens in Gmail; its text never comes
// through Northstar.
export default async function InboxPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [inbox, health, targets, proposals, google, googleWrites, loops] = await Promise.all([
    readApi(deps, "/inbox", InboxBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/inbox/link-targets", LinkTargetsBody),
    // Emails that may change an application's status (NS-321 slice 2), read apart so either
    // part can fail alone.
    readApi(deps, "/inbox/status-proposals", ProposalsBody),
    readApi(deps, "/settings/google", GoogleBody),
    readApi(deps, "/settings/google/writes", GoogleBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  // No targets read means no Link choice, never a guess: Dismiss still works.
  const linkTargets = targets.kind === "ok" ? targets.body.items : [];
  if (inbox.kind === "signed_out") redirect("/sign-in");
  const now = Date.now();
  const empty =
    inbox.kind === "ok" && inbox.body.applications.length === 0 && inbox.body.queued.length === 0;
  return (
    <AppShell current="/inbox" health={dotStatus(health)}>
      <SectionNav current="/inbox" />
      <div className={styles.inbox}>
        <div className={`card ${styles.intro}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="inbox" />
            </span>
            <h1>Inbox</h1>
          </div>
          {inbox.kind !== "ok" ? (
            <Unreadable what="Your inbox" unreachable={inbox.kind === "unreachable"} />
          ) : empty ? (
            <>
              <p>{INBOX_EMPTY}</p>
              <Link href="/pipeline" className={`link-arrow ${styles.direction}`}>
                See your applications
              </Link>
            </>
          ) : (
            <p className="muted">{INBOX_INTRO}</p>
          )}
        </div>
        <WaitingWrites context="mail" health={health} writes={googleWrites} loops={loops} />
        <GoogleAccess
          state={google.kind === "ok" ? google.body : null}
          writes={googleWrites.kind === "ok" ? googleWrites.body : null}
          health={health.kind === "ok" ? health.body : null}
          context="mail"
        />
        {proposals.kind === "ok" && proposals.body.items.length > 0 ? (
          <section className={`card ${styles.section}`} aria-labelledby="status-proposals">
            <div className={styles.heading}>
              <span className="icon-chip">
                <Icon name="check" />
              </span>
              <h2 id="status-proposals">{PROPOSALS_TITLE}</h2>
            </div>
            <p className="muted">{PROPOSALS_INTRO}</p>
            <ul className={styles.rows}>
              {proposalRows(proposals.body.items, now).map((p) => (
                <li key={p.key} className={styles.row}>
                  <div className={styles.message}>
                    <strong>{p.title}</strong>
                    <div>
                      <JobGrade score={p.fit?.score} band={p.fit?.band} />
                    </div>
                    <span>
                      {p.kind}. {p.means}
                    </span>
                    {p.movedOn ? <span>{p.movedOn}</span> : null}
                    {p.why ? <span className="muted">{p.why}</span> : null}
                    <span className={`muted ${styles.metadata}`}>{p.received}</span>
                  </div>
                  <div className={styles.actions}>
                    <GmailLink href={p.href} />
                    <ProposalActions gmailMessageId={p.key} status={p.status} label={p.title} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : proposals.kind === "error" || proposals.kind === "unreachable" ? (
          <section className="card">
            <Unreadable
              what="Emails that may change an application"
              unreachable={proposals.kind === "unreachable"}
            />
          </section>
        ) : null}
        {inbox.kind === "ok" && inbox.body.queued.length > 0 ? (
          <section className={`card ${styles.section}`} aria-labelledby="needs-link">
            <div className={styles.heading}>
              <span className="icon-chip">
                <Icon name="briefcase" />
              </span>
              <h2 id="needs-link">Which job is this about?</h2>
            </div>
            <p className="muted">
              Northstar couldn't tell which application these emails belong to. Pick the job and
              choose Link, or Dismiss one that isn't about a job. Linking doesn't change where an
              application stands.
            </p>
            <ul className={styles.rows}>
              {queuedRows(inbox.body.queued, now).map((q, i) => (
                <li key={q.key} className={styles.row}>
                  <div className={styles.message}>
                    <strong>{q.why}</strong>
                    <span className={`muted ${styles.metadata}`}>
                      {q.messages}, {q.received}
                    </span>
                    {q.grade ? <span>{q.grade}</span> : null}
                    {q.paulGrade ? <span>{q.paulGrade}</span> : null}
                  </div>
                  <div className={styles.actions}>
                    <GmailLink href={q.href} />
                    <QueueActions gmailThreadId={q.key} targets={linkTargets} label={q.why} />
                    <Regrade
                      gmailThreadId={q.key}
                      grade={inbox.body.queued[i]?.recruiterGrade}
                      label={q.why}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {inbox.kind === "ok"
          ? inbox.body.applications.map((a) => (
              <section key={a.applicationId} className={`card ${styles.section}`}>
                <div className={styles.heading}>
                  {a.company ? (
                    <Monogram name={a.company} />
                  ) : (
                    <span className="icon-chip">
                      <Icon name="inbox" />
                    </span>
                  )}
                  <h2>
                    <Link
                      href={`/pipeline/${a.applicationId}`}
                      className={styles.job}
                      aria-label={applicationTitle(a)}
                    >
                      {a.company ? <span className={styles.company}>{a.company}</span> : null}
                      <span className="link-arrow">
                        {applicationTitle({ jobTitle: a.jobTitle, company: null })}
                      </span>
                    </Link>
                  </h2>
                </div>
                <p className={styles.status}>
                  <JobGrade score={a.fit?.score} band={a.fit?.band} />
                  <span className="badge" data-tone="info">
                    {statusWord(a)}
                  </span>
                  <span className="muted">{originBadge(a)}</span>
                </p>
                <ul className={styles.rows}>
                  {threadRows(a, now).map((t, i) => (
                    <li key={t.key} className={styles.row}>
                      <div className={styles.message}>
                        <strong>{t.kind}</strong>
                        <span className={`muted ${styles.metadata}`}>
                          {t.messages}, {t.received}
                        </span>
                        {t.grade ? <span>{t.grade}</span> : null}
                        {t.paulGrade ? <span>{t.paulGrade}</span> : null}
                        {/* Who sent it is Paul's to judge (INB-011), so it stays in view. */}
                        {t.unverified ? (
                          <span className={styles.senderNote}>{t.unverified}.</span>
                        ) : null}
                      </div>
                      <div className={styles.actions}>
                        <GmailLink href={t.href} />
                        {/* How it was matched matters only when something looks wrong (NS-301). */}
                        <details className="fold">
                          <summary>Show details</summary>
                          <span className="muted">{t.linked}.</span>
                        </details>
                        <Regrade
                          gmailThreadId={t.key}
                          applicationId={a.applicationId}
                          grade={a.threads[i]?.recruiterGrade}
                          label={t.kind}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          : null}
      </div>
    </AppShell>
  );
}

// "Open in Gmail", only for a link gmailHref accepted (https, mail.google.com).
function GmailLink({ href }: { href: string | null }) {
  return href ? (
    <a className={styles.gmail} href={href} target="_blank" rel="noopener noreferrer">
      Open in Gmail <Icon name="arrow" />
    </a>
  ) : null;
}

// The Regrade control, only on a graded thread (NS-238 item 3): it starts at Paul's own letter, else
// the system's.
function Regrade({
  gmailThreadId,
  applicationId,
  grade,
  label,
}: {
  gmailThreadId: string;
  applicationId?: string;
  grade: GradeView | undefined;
  label: string;
}) {
  if (!grade) return null;
  return (
    <RegradeControl
      gmailThreadId={gmailThreadId}
      {...(applicationId === undefined ? {} : { applicationId })}
      current={grade.paulGrade ?? grade.grade}
      label={label}
    />
  );
}
