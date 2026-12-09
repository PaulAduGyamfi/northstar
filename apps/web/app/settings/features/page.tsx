import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  FeaturesBody,
  featureRows,
  shareStateWords,
  sourceWords,
  stateWords,
} from "../../../src/feature-settings";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { FeatureForm } from "./feature-form";
import featureStyles from "./feature-settings.module.css";
import { PresetPicker } from "./preset-picker";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// Settings → "What Northstar does for you" (NS-319, ADR-0035): each feature Paul can turn on or
// off here, with what it does, what it costs and what it never does. No file to edit and no
// restart. Signed out redirects to sign-in.
export default async function FeatureSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [features, health] = await Promise.all([
    readApi(deps, "/settings/features", FeaturesBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (features.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/features" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="gear" />
            </span>
            <h1>What Northstar does for you</h1>
          </div>
          {features.kind === "unreachable" ? (
            // The server is down: say so and show nothing else (web.md).
            <CantReach />
          ) : features.kind !== "ok" ? (
            <Unreadable what="These settings" />
          ) : (
            <p>
              Pick how much Northstar does on its own, or turn each part on or off below. You can
              change it any time.
            </p>
          )}
        </div>
        {features.kind === "ok" ? <PresetPicker preset={features.body.preset} /> : null}
        {features.kind === "ok" ? (
          <ul className={`feature-list ${featureStyles.list}`}>
            {featureRows(features.body).map((f) => (
              <li key={f.key} className={`card feature-card ${styles.panel} ${featureStyles.item}`}>
                <h2>{f.words.title}</h2>
                <p className="feature-text feature-state">
                  {f.kind === "switch"
                    ? stateWords(f.on)
                    : f.kind === "share"
                      ? shareStateWords(f.value)
                      : `${f.value} a day`}
                  . {sourceWords(f.setByYou)}
                </p>
                <p className="feature-text">{f.words.does}</p>
                <p className="feature-text">{f.words.costs}</p>
                <p className="feature-text">{f.words.never}</p>
                {f.words.needs === undefined ? null : (
                  <p className="feature-text">{f.words.needs}</p>
                )}
                {/* Keyed by the setting only, so the refresh after a save keeps its message. */}
                <FeatureForm key={f.key} feature={f} title={f.words.title} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </AppShell>
  );
}
