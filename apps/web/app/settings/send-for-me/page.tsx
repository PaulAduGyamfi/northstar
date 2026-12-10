import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import {
  KIND_KEYS,
  KindsBody,
  otherRulesLine,
  profileSendOn,
  SEND_WORDS,
  SendForMeBody,
} from "../../../src/send-for-me";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { KindSwitch } from "./kind-switch";
import { ProfileSwitch } from "./profile-switch";
import { SendForMeForm } from "./send-for-me-form";
import sendStyles from "./send-settings.module.css";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// Settings → "Send applications for me" (NS-326, APPLY-004): Paul's one rule for sending an
// application without asking him first. What always holds (a known job site, a form sent before,
// the two-minute stop) is said here, not offered. Signed out redirects to sign-in.
export default async function SendForMePage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [settings, kinds, health] = await Promise.all([
    readApi(deps, "/settings/send-for-me", SendForMeBody),
    readApi(deps, "/settings/send-for-me/kinds", KindsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (settings.kind === "signed_out") redirect("/sign-in");
  const other = settings.kind === "ok" ? otherRulesLine(settings.body.otherRules) : null;
  // The built-in rule's state comes from Status's switches (NS-416); unread means unknown.
  const profileOn = profileSendOn(health.kind === "ok" ? health.body.subsystems : null);
  return (
    <AppShell current="/settings/send-for-me" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="send" />
            </span>
            <h1>Send applications for me</h1>
          </div>
          {settings.kind === "unreachable" ? (
            // The server is down: say so and show nothing else (web.md).
            <CantReach />
          ) : settings.kind !== "ok" ? (
            <Unreadable what="This setting" />
          ) : (
            <p>{SEND_WORDS.intro}</p>
          )}
        </div>
        {settings.kind === "ok" ? (
          <>
            {/* Built into Northstar (ADR-0050): on unless Paul stops it here or on Status. */}
            <div className={`card ${styles.panel} ${sendStyles.controls}`}>
              <ProfileSwitch on={profileOn} />
            </div>
            <div className={`card ${sendStyles.safeguards}`}>
              <h2>{SEND_WORDS.ownTitle}</h2>
              <p className="feature-text feature-state">
                {settings.body.on ? SEND_WORDS.on : SEND_WORDS.off}
              </p>
              <p className="feature-text">{SEND_WORDS.always}</p>
              <p className="feature-text">{SEND_WORDS.undo}</p>
              <p className="feature-text">{SEND_WORDS.turnedDown}</p>
              <p className="feature-text">{SEND_WORDS.waitsForNow}</p>
              {other === null ? null : <p className="feature-text">{other}</p>}
            </div>
            <div className={`card ${styles.panel} ${sendStyles.controls}`}>
              <SendForMeForm on={settings.body.on} rule={settings.body.rule} />
            </div>
            {/* The other kinds Northstar may approve for Paul (ADR-0043), one switch each. */}
            {kinds.kind === "ok" ? (
              KIND_KEYS.map((kind) => (
                <div key={kind} className={`card ${styles.panel} ${sendStyles.controls}`}>
                  <KindSwitch kind={kind} state={kinds.body[kind]} />
                </div>
              ))
            ) : (
              <Unreadable what="The other switches" />
            )}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
