import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AnswersBody, MAIN_QUESTIONS, OTHER_QUESTIONS } from "../../../src/answers";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { ProfileAnswersBody } from "../../../src/profile-answers";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { AnswersForm } from "./answer-form";
import { NarrativeForm } from "./narrative-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Answers for application forms" on Settings (ANS-001/003): factual answers and reusable
// short answers the signed-in person writes or imports, before a job asks them.
export default async function AnswersSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [answers, health, narrative] = await Promise.all([
    readApi(deps, "/settings/answers", AnswersBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/profile/answers", ProfileAnswersBody),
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
          <Unreadable what="Your answers" />
        ) : (
          <>
            <p className="muted">
              Northstar fills these into application forms for you to check before anything is sent.
              It never guesses: a question you haven't answered is left for you.
            </p>
            <AnswersForm
              main={MAIN_QUESTIONS}
              other={OTHER_QUESTIONS}
              stored={answers.body.answers}
            />
          </>
        )}
      </div>
      {narrative.kind === "ok" ? <NarrativeForm items={narrative.body.items} /> : null}
    </AppShell>
  );
}
