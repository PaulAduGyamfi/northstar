import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CantReach } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { SESSION_COOKIE } from "../../src/session";
import { SETTINGS_GROUPS } from "../../src/settings-index";
import { dotStatus, HealthBody, readApi } from "../../src/system";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings (NS-292 slice 2, grouped since NS-303): one place the nav's "More → Settings" opens,
// listing each settings page under "Your details" or "How Northstar works" (`SETTINGS_GROUPS`).
// Signed out redirects to sign-in; an unreachable API shows nothing else (web.md).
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
          SETTINGS_GROUPS.map((group) => (
            <section key={group.heading}>
              <h2>{group.heading}</h2>
              <ul className="status-list">
                {group.pages.map((page) => (
                  <li key={page.href}>
                    <Link href={page.href}>{page.title}</Link>
                    <span className="muted">{page.line}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </AppShell>
  );
}
