import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../../src/app-shell";
import { CantReach, Unreadable } from "../../../../src/cant-reach";
import { webConfig } from "../../../../src/config";
import { SESSION_COOKIE } from "../../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../../src/system";
import { hasPendingApproval, QuestionsBody, TYPED_WORDS } from "../../../../src/typed-answer";
import { RefreshWhileWorking } from "../../../refresh-while-working";
import { AnswerUpdates } from "../../remember-answer";
import { TypedAnswerForm } from "./typed-answer-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The questions an application stopped at with no saved answer (NS-341): one box each, saved
// through the API's session route as an answer waiting for Paul's OK in Review. The question
// shows in Northstar's own wording, never the employer's. Signed out redirects to sign-in.
export default async function TypedAnswersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  // Only a uuid is ever put into the API path.
  const [found, health] = await Promise.all([
    UUID.test(id)
      ? readApi(deps, `/applications/questions?id=${id}`, QuestionsBody)
      : Promise.resolve({ kind: "error" as const, status: 404 }),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (found.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <Link href={`/pipeline/${encodeURIComponent(id)}`} className="settings-back">
        {TYPED_WORDS.back}
      </Link>
      <div className="card">
        <h1>{TYPED_WORDS.title}</h1>
        <AnswerUpdates key={id}>
          {found.kind === "unreachable" ? (
            // The server is down: say so and show nothing else (web.md).
            <CantReach />
          ) : found.kind !== "ok" ? (
            <Unreadable what="These questions" />
          ) : found.body.questions.length === 0 ? (
            <p>{TYPED_WORDS.none}</p>
          ) : (
            <>
              <p>Review each draft or add your own answer.</p>
              <p className="muted">{TYPED_WORDS.company}</p>
              {hasPendingApproval(found.body.questions) ? <RefreshWhileWorking /> : null}
              <ul className="typed-answers">
                {found.body.questions.map((q) => (
                  <li key={q.fieldName}>
                    <TypedAnswerForm
                      key={q.confirmationVersion ?? q.choiceVersion}
                      applicationId={id}
                      question={q}
                      inline
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </AnswerUpdates>
      </div>
    </AppShell>
  );
}
