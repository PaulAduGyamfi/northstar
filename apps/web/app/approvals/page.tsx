import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { ApplicationRow } from "../../src/application-row";
import { focusRequestId, QueueBody } from "../../src/approvals";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { GoogleBody } from "../../src/google-connect";
import { HandoffsBody, handoffCards } from "../../src/handoffs";
import { LoopsBody } from "../../src/loops";
import { reviewWork } from "../../src/nav-status";
import { ApplicationsBody } from "../../src/pipeline";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { WaitingWrites } from "../../src/waiting-writes";
import { NeedsYourHands } from "../needs-your-hands";
import hands from "../needs-your-hands.module.css";
import { ApprovalQueue } from "./approval-queue";

// Asked for on every request: the queue changes as agents file requests and depends on Paul's session.
export const dynamic = "force-dynamic";

// The approval queue (NS-139, APR-001): decisions, site steps and blocked forms. Signed out
// redirects to sign-in; nothing renders without his session.
// `?request=<id>` comes from a notification (NS-204): that request is selected and marked.
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const focusId = focusRequestId((await searchParams).request);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [queue, health, handoffs, applications, googleWrites, loops] = await Promise.all([
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/handoffs", HandoffsBody),
    readApi(deps, "/applications", ApplicationsBody),
    readApi(deps, "/settings/google/writes", GoogleBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  if ([queue, health, handoffs, applications].some((r) => r.kind === "signed_out"))
    redirect("/sign-in");
  const work = reviewWork(queue, handoffs, applications);
  const cards = handoffCards(
    work.handoffs,
    handoffs.kind === "ok" && handoffs.body.extensionReady === true,
    applications.kind === "ok" ? applications.body.items : [],
    handoffs.kind === "ok" && handoffs.body.oneClickOn === true,
  );
  const steps = cards.length + work.blocked.length;
  return (
    <AppShell current="/approvals" health={dotStatus(health)}>
      <div className="queue-page">
        <div className="page-title">
          <h1>Review</h1>
          {steps > 0 && work.requests.length > 0 ? (
            <a className="link-arrow" href="#application-steps">
              {steps} application {steps === 1 ? "step" : "steps"} below
            </a>
          ) : null}
        </div>
        <WaitingWrites context="all" health={health} writes={googleWrites} loops={loops} />
        {queue.kind !== "ok" ? (
          <Unreadable
            what="Approvals"
            unreachable={queue.kind === "unreachable"}
            note="Nothing has been decided."
          />
        ) : (
          <ApprovalQueue
            items={work.requests}
            focusId={focusId}
            onlyApprovals={steps === 0 && work.count !== null}
          />
        )}
        <div id="application-steps">
          {handoffs.kind !== "ok" ? (
            <Unreadable what="Job site steps" unreachable={handoffs.kind === "unreachable"} />
          ) : null}
          {cards.length > 0 ? (
            <section className={`card mt-6 ${hands.section}`} aria-labelledby="site-steps">
              <h2 id="site-steps">
                Finish on the job site <span className={hands.count}>{cards.length}</span>
              </h2>
              <NeedsYourHands cards={cards} />
            </section>
          ) : null}
          {applications.kind !== "ok" ? (
            <Unreadable
              what="Applications needing input"
              unreachable={applications.kind === "unreachable"}
            />
          ) : null}
          {work.blocked.length > 0 ? (
            <section className="mt-6" aria-labelledby="application-input">
              <h2 id="application-input">
                Applications needing input{" "}
                <span className={hands.count}>{work.blocked.length}</span>
              </h2>
              <p className="muted">
                Open an application to see what’s missing and take the next step.
              </p>
              <ul className="row-list m-0 list-none p-0">
                {work.blocked.map((app) => (
                  <li key={app.applicationId}>
                    <Link
                      href={`/pipeline/${encodeURIComponent(app.applicationId)}`}
                      className="row-link block text-ink no-underline hover:bg-hover"
                    >
                      <ApplicationRow app={app} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </AppShell>
  );
}
