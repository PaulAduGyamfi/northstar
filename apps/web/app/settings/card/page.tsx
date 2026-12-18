import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { CARD_PAGE_INTRO, ShareStatusBody } from "../../../src/career-dna-share";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { SharePanel, TakeDownAnyway } from "./share-panel";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Account → Career DNA card (NS-525, ADR-0081): what the card may show, its request for Paul's OK,
// Publish and Take it down. Apart from the report's own page, which has no share (Paul, 2026-12-02).
export default async function CardSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [health, share] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/career-dna/share", ShareStatusBody),
  ]);
  if (health.kind === "signed_out" || share.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/card" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="user" />
            </span>
            <h1>Your Career DNA card</h1>
          </div>
          {health.kind === "unreachable" ? (
            <CantReach />
          ) : (
            <p className="muted">{CARD_PAGE_INTRO}</p>
          )}
        </div>
        {health.kind === "unreachable" ? null : (
          <div className={`card ${styles.panel}`}>
            {share.kind === "ok" ? (
              <SharePanel status={share.body} linkBase={webConfig().apiOrigin} />
            ) : (
              <>
                <Unreadable what="Your card" unreachable={share.kind === "unreachable"} />
                <TakeDownAnyway />
              </>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
