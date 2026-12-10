import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import {
  DOMAINS_INTRO,
  DomainsBody,
  SUGGESTIONS_INTRO,
  SUGGESTIONS_TITLE,
} from "../../../src/company-domains";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { CompanyDomainsForm } from "./domains-form";
import { SuggestionSection } from "./suggestion-list";

// Asked for on every request: it needs Paul's session, and a change must show at once.
export const dynamic = "force-dynamic";

// "Company web addresses" on Settings (NS-369, #781): the app version of `jobs domains`. Each of
// Paul's companies with the addresses saved for it, to add or remove. Signed out redirects to
// sign-in. Since NS-404 slice 2 the addresses Northstar suggests come first, each with Yes and
// No; a list that can't be read says so.
export default async function DomainsSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [domains, health] = await Promise.all([
    readApi(deps, "/settings/domains", DomainsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (domains.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/domains" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="briefcase" />
            </span>
            <h1>Company web addresses</h1>
          </div>
          {domains.kind === "unreachable" ? (
            <CantReach />
          ) : domains.kind !== "ok" ? (
            <Unreadable what="Your companies' web addresses" />
          ) : (
            <p className="muted">{DOMAINS_INTRO}</p>
          )}
        </div>
        {domains.kind !== "ok" ? null : domains.body.suggestions === null ? (
          <div className={`card ${styles.panel}`}>
            <h2>{SUGGESTIONS_TITLE}</h2>
            <Unreadable what="Suggested addresses" />
          </div>
        ) : (
          // Always mounted while readable (nothing drawn while empty), so its answer stays.
          <SuggestionSection
            suggestions={domains.body.suggestions}
            more={null}
            className={`card ${styles.panel}`}
            id="suggestions"
            labelledBy="suggestions-title"
          >
            <h2 id="suggestions-title">{SUGGESTIONS_TITLE}</h2>
            <p className="muted">{SUGGESTIONS_INTRO}</p>
          </SuggestionSection>
        )}
        {domains.kind === "ok" && domains.body.companies.length === 0 ? (
          <div className={`card ${styles.panel}`}>
            <p className="muted">
              No companies yet. A company shows up here once you save one of its jobs.
            </p>
          </div>
        ) : null}
        {domains.kind === "ok"
          ? domains.body.companies.map((c) => (
              <div key={c.companyId} className={`card ${styles.panel}`}>
                <CompanyDomainsForm company={c} />
              </div>
            ))
          : null}
      </div>
    </AppShell>
  );
}
