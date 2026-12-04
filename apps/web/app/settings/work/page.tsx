import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { answerWords, WorkBody } from "../../../src/work-settings";
import styles from "../profile-settings.module.css";
import { WorkForm } from "./work-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Work since your last job" on Settings (NS-324 slice 2a, DX-010): what `profile work set` and
// `profile work show` do, as a form. Signed out redirects to sign-in.
export default async function WorkSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [work, health] = await Promise.all([
    readApi(deps, "/profile/work", WorkBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (work.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/work" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="briefcase" />
            </span>
            <h1>Work since your last job</h1>
          </div>
          {work.kind !== "ok" ? (
            <Unreadable what="Your work" unreachable={work.kind === "unreachable"} />
          ) : (
            <p className="muted">
              Add the projects and courses you've done since your last job. Each one goes on your
              resume in your own words.
            </p>
          )}
        </div>
        {work.kind !== "ok" ? null : (
          <>
            <section className={`card ${styles.answer}`} aria-labelledby="work-answer">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="sparkle" />
                </span>
                <h2 id="work-answer">When someone asks what you've been doing</h2>
              </div>
              <p>{answerWords(work.body)}</p>
            </section>
            <div className={`card ${styles.panel} ${styles.work}`}>
              <WorkForm entries={work.body.entries} />
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
