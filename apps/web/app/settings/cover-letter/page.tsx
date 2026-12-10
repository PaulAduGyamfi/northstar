import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { INTRO, LetterView, NOT_USED_YET } from "../../../src/cover-letter";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";

import styles from "../profile-settings.module.css";
import { CoverLetterForm } from "./cover-letter-form";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings → Your cover letter (NS-390 slice 2a): Paul adds his own cover letter as a PDF.
// Signed out redirects to sign-in; an unreachable API shows nothing else (web.md).
export default async function CoverLetterSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [health, view] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/profile/cover-letter", LetterView),
  ]);
  if (health.kind === "signed_out" || view.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/cover-letter" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="inbox" />
            </span>
            <h1>Your cover letter</h1>
          </div>
          {health.kind === "unreachable" ? (
            <CantReach />
          ) : (
            <>
              <p className="muted">{INTRO}</p>
              <p className="muted">{NOT_USED_YET}</p>
            </>
          )}
        </div>
        {health.kind === "unreachable" ? null : (
          <div className={`card ${styles.panel} ${styles.resume}`}>
            {view.kind === "ok" ? (
              <CoverLetterForm initial={view.body.letter} />
            ) : (
              <Unreadable what="Your cover letter" unreachable={view.kind === "unreachable"} />
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
