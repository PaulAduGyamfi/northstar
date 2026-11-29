import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CANT_REACH } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { INTERVIEWS_INTRO, InterviewsBody, NO_INTERVIEWS } from "../../src/interviews";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { Interviews } from "./interview-list";

// Asked for on every request: a new detection or decision shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

// Interviews found on Paul's calendar (NS-240 slice 5, CAL-002). An invite isn't authenticated,
// so each one is "not verified" until he confirms or dismisses it, and neither choice moves an
// application's status. Signed out redirects to sign-in. No nav link: the nav's five tabs are
// fixed; Today links here.
export default async function InterviewsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [interviews, health] = await Promise.all([
    readApi(deps, "/interviews", InterviewsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (interviews.kind === "signed_out") redirect("/sign-in");
  const items = interviews.kind === "ok" ? interviews.body.items : [];
  return (
    <AppShell current="/interviews" health={dotStatus(health)}>
      <div className="card">
        <h1>Interviews</h1>
        {interviews.kind !== "ok" ? (
          <p className="muted">
            {interviews.kind === "unreachable" ? CANT_REACH : "Interviews can't be read right now."}
          </p>
        ) : interviews.body.items.length === 0 ? (
          <p>{NO_INTERVIEWS}</p>
        ) : (
          <p className="muted">{INTERVIEWS_INTRO}</p>
        )}
      </div>
      {items.length === 0 ? null : <Interviews items={items} />}
    </AppShell>
  );
}
