import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { VoiceBody } from "../../../src/voice-settings";
import styles from "../profile-settings.module.css";
import { PhraseForm } from "./phrase-form";
import { SamplesForm } from "./samples-form";
import { VoiceGuide } from "./voice-guide";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "How you write" on Settings (NS-324 slice 3, ANS-007): what `profile voice --save` and
// `profile voice review` do, as a page. Signed out redirects to sign-in.
export default async function VoiceSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [voice, health] = await Promise.all([
    readApi(deps, "/profile/voice", VoiceBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (voice.kind === "signed_out") redirect("/sign-in");
  const newest = voice.kind === "ok" ? voice.body.newest : null;
  return (
    <AppShell current="/settings/voice" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="sparkle" />
            </span>
            <h1>How you write</h1>
          </div>
          <p className="muted">
            Northstar drafts answers and replies for you to check. Paste a few things you wrote,
            like emails or posts, so the drafts sound like you. Northstar keeps only counts and a
            few short phrases, never your writing.
          </p>
          {voice.kind !== "ok" ? (
            <Unreadable what="How you write" unreachable={voice.kind === "unreachable"} />
          ) : newest === null ? (
            <p>Northstar hasn't measured your writing yet.</p>
          ) : null}
        </div>
        {voice.kind === "ok" && newest !== null ? (
          <div className={`card ${styles.panel} ${styles.voiceGuide}`}>
            <VoiceGuide measures={newest.measures} />
            {/* Keyed on the version, so a new measure starts the choices afresh. */}
            <PhraseForm key={newest.version} view={voice.body} />
          </div>
        ) : null}
        {voice.kind === "ok" ? (
          <section
            className={`card ${styles.panel} ${styles.samples}`}
            aria-labelledby="voice-samples"
          >
            <h2 id="voice-samples">
              {newest === null ? "Add your writing" : "Measure new writing"}
            </h2>
            <SamplesForm main={newest === null} />
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
