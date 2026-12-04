import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { AlertSettingsBody, alertRows } from "../../../src/search-settings";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import watchStyles from "../watch-settings.module.css";
import { AlertSettingForm } from "./alert-setting-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// Settings → Fresh-job alerts (NS-199 slice 3, SRC-015/017; plain words since NS-303): when
// fresh-job alerts are held for quiet hours, in which time zone, and whether tier-1 boards may
// break them. Each is Paul's own choice or falls back to its ALERT_* default.
// Signed out redirects to sign-in.
export default async function SearchSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [alerts, health] = await Promise.all([
    readApi(deps, "/settings/alerts", AlertSettingsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (alerts.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/search" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="clock" />
            </span>
            <h1>Fresh-job alerts</h1>
          </div>
          {alerts.kind === "unreachable" ? (
            // The API is down: say so and show nothing else (web.md).
            <CantReach />
          ) : alerts.kind !== "ok" ? (
            <Unreadable what="Your alert settings" />
          ) : (
            <p className="muted">
              When Northstar finds a fresh job that fits, it tells you. During your quiet hours it
              waits and tells you when they end.
            </p>
          )}
        </div>
        {alerts.kind === "ok" ? (
          <div className={`card ${styles.panel} ${watchStyles.alerts}`}>
            <ul className="switch-list">
              {alertRows(alerts.body).map((r) => (
                <li key={r.field}>
                  <span>
                    {r.label}: {r.value}
                  </span>
                  <span className="muted">{r.source}</span>
                  {/* Keyed by the field only, so the refresh after a save keeps "Saved." on
                      screen; the form takes the new values itself (NS-303). */}
                  <AlertSettingForm key={r.field} field={r.field} settings={alerts.body} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
