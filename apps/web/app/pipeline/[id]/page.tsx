import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CANT_REACH } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  cardTitle,
  detailAction,
  nextStep,
  STATUS_WORDS,
  TimelineBody,
  whenText,
} from "../../../src/pipeline";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { PrepareAgain } from "./prepare-again";

// Asked for on every request: the timeline grows as things happen, and it depends on Paul's session.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// One application's timeline (NS-168, DSH-006): every event about it, oldest first, in the feed's
// own sentences. Since NS-293 a turned-down application has "Prepare it again".
export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  // Only a uuid is ever put into the API path.
  const [found, health] = await Promise.all([
    UUID.test(id)
      ? readApi(deps, `/applications/timeline?id=${id}`, TimelineBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (found.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <p>
        <Link href="/pipeline">Back to the pipeline</Link>
      </p>
      <div className="card">
        {found.kind === "ok" ? (
          <>
            <h1>{cardTitle(found.body.application)}</h1>
            {/* Its status, then what happens next in a plain sentence (NS-312). */}
            <p>
              <span className="status-label status-word">
                {STATUS_WORDS[found.body.application.status]}
              </span>{" "}
              {nextStep(found.body.application.status, found.body.canPrepareAgain)}
            </p>
            {(() => {
              // Its one main action while it waits for Paul (NS-301).
              const action = detailAction(
                found.body.application.status,
                found.body.canPrepareAgain,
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
            <h2>What happened</h2>
            {found.body.items.length === 0 ? (
              <p className="muted">Nothing has happened to it yet.</p>
            ) : (
              <ol className="feed">
                {found.body.items.map((i, n) => (
                  // Events have no id here; their order is fixed (oldest first).
                  // biome-ignore lint/suspicious/noArrayIndexKey: the list is static and ordered
                  <li key={n}>
                    <span className="muted">{whenText(i.occurredAt)}</span> {i.line}
                  </li>
                ))}
              </ol>
            )}
          </>
        ) : (
          <p className="muted">
            {found.kind === "unreachable"
              ? CANT_REACH
              : found.kind === "error" && found.status === 404
                ? "That application doesn't exist."
                : "This application can't be read right now."}
          </p>
        )}
      </div>
    </AppShell>
  );
}
