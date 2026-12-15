import { cookies } from "next/headers";
import Link from "next/link";
import { AppShell } from "../../../src/app-shell";
import { APPROVE_MEANS, QueueBody, whoFor } from "../../../src/approvals";
import {
  approveButtonLabel,
  NOT_WAITING,
  SIGNED_OUT_LINE,
  SIGNED_OUT_TITLE,
  waitingApplication,
} from "../../../src/approve-one";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { RequestGrade } from "../request-grade";
import { ResumePreview } from "../resume-preview";
import { ApproveButton } from "./approve-button";
import { PasskeyFirst } from "./passkey-first";

// Asked for on every request: it depends on Paul's session and on what still waits.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The page an application's notification opens with "Approve" (NS-325, ADR-0041 as Paul accepted
// it). Any link can open it, so it never acts on load: it shows the job, what approving does and
// the resume, then one button naming the job. Signed out, it asks for the passkey sign-in first.
export default async function ApprovePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams).request;
  const requestId = typeof raw === "string" && UUID.test(raw) ? raw : null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [queue, health] = await Promise.all([
    readApi(deps, "/approvals?kind=application_package", QueueBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (queue.kind === "signed_out") {
    return (
      <main className="page">
        <div className="card">
          <h1>{SIGNED_OUT_TITLE}</h1>
          <p>{SIGNED_OUT_LINE}</p>
          <PasskeyFirst />
        </div>
      </main>
    );
  }
  const item =
    queue.kind === "ok" && requestId !== null
      ? waitingApplication(queue.body.items, requestId)
      : null;
  return (
    <AppShell current="/approvals/approve" health={dotStatus(health)}>
      <div className="card">
        <h1>Approve an application</h1>
        {queue.kind !== "ok" ? (
          <Unreadable what="This application" unreachable={queue.kind === "unreachable"} />
        ) : item === null ? (
          <>
            <p>{NOT_WAITING}</p>
            <p>
              <Link href="/approvals">Open To approve</Link>
            </p>
          </>
        ) : (
          <>
            <div className="decision-head">
              {whoFor(item) ? <p className="who-for">For {whoFor(item)}</p> : null}
              <RequestGrade item={item} />
            </div>
            <p>{APPROVE_MEANS.application_package}</p>
            <ResumePreview
              jobTitle={item.jobTitle}
              requestId={item.requestId}
              missing="The resume file for this application isn't saved, so it can't be shown."
            />
            <ApproveButton requestId={item.requestId} label={approveButtonLabel(item)} />
            <p>
              <Link href={`/approvals?request=${item.requestId}`}>
                See its answers in To approve
              </Link>
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}
