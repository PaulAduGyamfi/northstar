import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CantReach } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings (NS-292 slice 2): one place the nav's "More → Settings" opens, listing each settings
// page. Signed out redirects to sign-in; an unreachable API shows nothing else (web.md).
export default async function SettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const health = await readApi(deps, "/system/health", HealthBody);
  if (health.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings" health={dotStatus(health)}>
      <div className="card">
        <h1>Settings</h1>
        {health.kind === "unreachable" ? (
          <CantReach />
        ) : (
          <ul className="status-list">
            <li>
              <Link href="/settings/resume">Your resume</Link>
              <span className="muted">Add your resume so Northstar can fill in applications.</span>
            </li>
            <li>
              <Link href="/settings/contact">Your contact details</Link>
              <span className="muted">Your name, email and phone, for application forms.</span>
            </li>
            <li>
              <Link href="/settings/jobs">What jobs you want</Link>
              <span className="muted">
                Job titles, places, pay and what rules a job out, so Northstar knows which jobs fit.
              </span>
            </li>
            <li>
              <Link href="/settings/answers">Answers for application forms</Link>
              <span className="muted">
                Whether you can work in a country, need a visa sponsor, and other questions forms
                ask.
              </span>
            </li>
            <li>
              <Link href="/settings/companies">Companies to watch</Link>
              <span className="muted">
                The companies whose job lists Northstar checks for new jobs.
              </span>
            </li>
            <li>
              <Link href="/settings/accounts">Accounts</Link>
              <span className="muted">
                Your accounts on company job sites and what you agreed to.
              </span>
            </li>
            <li>
              <Link href="/settings/search">Fresh-job alerts</Link>
              <span className="muted">Quiet hours and your time zone for new-job alerts.</span>
            </li>
          </ul>
        )}
      </div>
    </AppShell>
  );
}
