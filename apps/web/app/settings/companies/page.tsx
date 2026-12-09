import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import {
  DISCOVERY_NOTE,
  DISCOVERY_PAUSED,
  foundCountLine,
  WatchesBody,
} from "../../../src/company-watch";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import watchStyles from "../watch-settings.module.css";
import { AddCompany, DiscoveryToggle, WatchList } from "./companies-form";

// Asked for on every request: it needs Paul's session, and a change must show at once.
export const dynamic = "force-dynamic";

// "Companies to watch" on Settings (NS-298 slice 3, SRC-002/SRC-013): the companies whose job
// lists Northstar checks for new jobs, added from a pasted link through the same check as
// `jobs watch add`. Signed out redirects to sign-in.
export default async function CompaniesSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [watches, health] = await Promise.all([
    readApi(deps, "/settings/companies", WatchesBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (watches.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/companies" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="briefcase" />
            </span>
            <h1>Companies to watch</h1>
          </div>
          {watches.kind === "unreachable" ? (
            // The API is down: say so and show nothing else (web.md).
            <CantReach />
          ) : watches.kind !== "ok" ? (
            <Unreadable what="Your companies" />
          ) : (
            <p className="muted">
              Northstar checks these companies' job lists for new jobs and tells you about fresh
              ones that fit.
            </p>
          )}
        </div>
        {watches.kind === "ok" ? (
          <>
            <div className={`card ${styles.panel} ${watchStyles.discovery}`}>
              <p className="muted">{DISCOVERY_NOTE}</p>
              {/* NS-330 slice 4: how many it found, and the one control that stops it finding more. */}
              <p>{foundCountLine(watches.body.foundCount)}</p>
              {watches.body.discoveryOn ? null : <p className="muted">{DISCOVERY_PAUSED}</p>}
              <DiscoveryToggle on={watches.body.discoveryOn} />
            </div>
            <div className={`card ${styles.panel} ${watchStyles.addCompany}`}>
              <AddCompany />
            </div>
            <div className={`card ${styles.panel} ${watchStyles.watches}`}>
              <WatchList watches={watches.body.watches} />
            </div>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
