import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CantReach } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { Icon } from "../../src/icons";
import { SESSION_COOKIE } from "../../src/session";
import { SETTINGS_GROUPS } from "../../src/settings-index";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import styles from "./settings-index.module.css";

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
    <AppShell current="/settings" health={dotStatus(health)} wide>
      <div className={styles.page}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="gear" />
            </span>
            <h1>Settings</h1>
          </div>
          {health.kind === "unreachable" ? <CantReach /> : null}
        </div>
        {health.kind === "unreachable" ? null : (
          <div className={styles.groups}>
            {SETTINGS_GROUPS.map((group, i) => (
              <section key={group.heading} className={`card ${styles.group}`}>
                <div className={styles.heading}>
                  <span className="icon-chip">
                    <Icon name={i === 0 ? "user" : "gear"} />
                  </span>
                  <h2>{group.heading}</h2>
                </div>
                <ul className={styles.rows}>
                  {group.pages.map((page) => {
                    const id = `setting-${page.href.slice("/settings/".length)}`;
                    return (
                      <li key={page.href}>
                        <Link
                          href={page.href}
                          className={styles.link}
                          aria-labelledby={`${id}-title`}
                          aria-describedby={`${id}-description`}
                        >
                          <span className={styles.copy}>
                            <span id={`${id}-title`} className={styles.title}>
                              {page.title}
                            </span>
                            <span
                              id={`${id}-description`}
                              className={`muted ${styles.description}`}
                            >
                              {page.line}
                            </span>
                          </span>
                          <Icon name="chevron" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
