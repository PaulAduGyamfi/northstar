import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AnswersBody, answersFor, MAIN_QUESTIONS, OTHER_QUESTIONS } from "../../../src/answers";
import { AppShell } from "../../../src/app-shell";
import { CantReach } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { AnswerForm } from "./answer-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Answers for application forms" on Settings (NS-298 slice 4, ANS-001): the factual questions
// forms ask, each saved through the same checks as `profile settings set`. Nothing is filled in
// for Paul. Signed out redirects to sign-in.
export default async function AnswersSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [answers, health] = await Promise.all([
    readApi(deps, "/settings/answers", AnswersBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (answers.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/answers" health={dotStatus(health)}>
      <div className="card">
        <h1>Answers for application forms</h1>
        {answers.kind === "unreachable" ? (
          // The API is down: say so and show nothing else (web.md).
          <CantReach />
        ) : answers.kind !== "ok" ? (
          <p className="muted">Your answers can't be read right now.</p>
        ) : (
          <>
            <p className="muted">
              Northstar fills these into application forms for you to check before anything is sent.
              It never guesses: a question you haven't answered is left for you.
            </p>
            <h2>Asked by almost every form</h2>
            {MAIN_QUESTIONS.map((q) => (
              <AnswerForm
                key={q.field}
                info={q}
                stored={answersFor(answers.body.answers, q.field)}
              />
            ))}
            <h2>Asked by some forms</h2>
            {OTHER_QUESTIONS.map((q) => (
              <AnswerForm
                key={q.field}
                info={q}
                stored={answersFor(answers.body.answers, q.field)}
              />
            ))}
          </>
        )}
      </div>
    </AppShell>
  );
}
