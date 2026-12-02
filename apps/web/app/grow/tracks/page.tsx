import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { TracksBody } from "../../../src/grow-tracks";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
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
      <div className="card">
        <h1>Your skills and projects</h1>
        {tracks.kind === "unreachable" ? (
          <CantReach />
        ) : tracks.kind !== "ok" ? (
          <p className="muted">Your skills can't be read right now.</p>
        ) : (
          <>
            <p className="muted">
              Add what you want to get better at. Northstar plans time for each one every week.
            </p>
            <p>
              <Link href="/grow">Back to Grow</Link>
            </p>
          </>
        )}
      </div>
      {tracks.kind === "ok" ? (
        <>
          <TracksForm tracks={tracks.body.tracks} />
          <section className="card" aria-labelledby="time">
            <h2 id="time">How much time you have</h2>
            {tracks.body.settingsStored ? null : (
              <p className="muted">These are Northstar's starting numbers. Change them any time.</p>
            )}
            <SettingsForm settings={tracks.body.settings} />
          </section>
        </>
      ) : null}
    </AppShell>
  );
}
