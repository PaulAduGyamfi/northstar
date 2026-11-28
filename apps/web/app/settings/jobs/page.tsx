import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { webConfig } from "../../../src/config";
import { JobPreferencesBody } from "../../../src/job-settings";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { JobForm } from "./job-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "What jobs you want" on Settings (NS-298 slice 2, MAT-001/MAT-003): the search preferences that
// decide which jobs fit, saved through the same checks as `jobs prefs set`. Signed out redirects
// to sign-in.
export default async function JobSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [prefs, health] = await Promise.all([
    readApi(deps, "/settings/jobs", JobPreferencesBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (prefs.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/jobs" health={dotStatus(health)}>
      <div className="card">
        <h1>What jobs you want</h1>
        {prefs.kind === "unreachable" ? (
          // The API is down: say so and show nothing else (web.md).
          <p className="muted">Northstar isn't answering right now. Try again in a moment.</p>
        ) : prefs.kind !== "ok" ? (
          <p className="muted">Your choices can't be read right now.</p>
        ) : (
          <>
            <p className="muted">
              Northstar uses these to decide which jobs fit you. When you save, it checks every job
              again.
            </p>
            {prefs.body.set ? null : <p className="muted">You haven't saved any choices yet.</p>}
            <JobForm values={prefs.body.values} />
          </>
        )}
      </div>
    </AppShell>
  );
}
