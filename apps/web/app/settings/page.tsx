import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { webConfig } from "../../src/config";
import { readSession, SESSION_COOKIE } from "../../src/session";
import { SETTINGS_LINKS } from "../../src/settings-index";
import { dotStatus, HealthBody, readApi } from "../../src/system";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings (NS-298 slice 2): every page that sets Northstar up, each with one plain line. Linked
// from Today until #494's "More" menu lands. Signed out redirects to sign-in.
export default async function SettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [session, health] = await Promise.all([
    readSession(deps),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (session.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings" health={dotStatus(health)}>
      <div className="card">
        <h1>Settings</h1>
        {session.kind !== "signed_in" ? (
          // The API is down: say so and show nothing else (web.md).
          <p className="muted">Northstar isn't answering right now. Try again in a moment.</p>
        ) : (
          <ul className="switch-list">
            {SETTINGS_LINKS.map((s) => (
              <li key={s.href}>
                <Link href={s.href}>{s.title}</Link>
                <span className="muted">{s.line}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
