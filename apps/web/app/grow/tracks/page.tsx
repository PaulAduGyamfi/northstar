import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { TracksBody } from "../../../src/grow-tracks";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../grow.module.css";
import { SettingsForm } from "./settings-form";
import { TracksForm } from "./tracks-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Your skills and projects" (NS-324 slice 1, GRW-001…004): what `profile growth tracks set` and
// `growth settings set` do, as forms. Signed out redirects to sign-in.
export default async function GrowTracksPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [tracks, health] = await Promise.all([
    readApi(deps, "/growth/tracks", TracksBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (tracks.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/grow/tracks" health={dotStatus(health)}>
      <div className={styles.page}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="briefcase" />
            </span>
            <h1>Your skills and projects</h1>
          </div>
          {tracks.kind !== "ok" ? (
            <Unreadable what="Your skills" unreachable={tracks.kind === "unreachable"} />
          ) : (
            <>
              <p className="muted">
                Add what you want to get better at. Northstar plans time for each one every week.
              </p>
              <Link href="/grow" className={styles.link}>
                Back to Grow
              </Link>
            </>
          )}
        </div>
        {tracks.kind === "ok" ? (
          <>
            <TracksForm tracks={tracks.body.tracks} />
            <section className={`card ${styles.settings}`} aria-labelledby="time">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="clock" />
                </span>
                <h2 id="time">How much time you have</h2>
              </div>
              {tracks.body.settingsStored ? null : (
                <p className="muted">
                  These are Northstar's starting numbers. Change them any time.
                </p>
              )}
              <SettingsForm settings={tracks.body.settings} />
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
