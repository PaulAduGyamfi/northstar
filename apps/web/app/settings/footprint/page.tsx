import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { ContactBody } from "../../../src/contact-settings";
import {
  FOOTPRINT_INTRO,
  FOOTPRINT_TITLE,
  FootprintBody,
  knownRows,
  NEVER_VISITS,
  nextStep,
  summaryLine,
} from "../../../src/footprint";
import { Icon } from "../../../src/icons";
import { JobPreferencesBody } from "../../../src/job-settings";
import { KitBody, linksBlock } from "../../../src/profile-kit";
import { sameAsSnippet } from "../../../src/same-as";
import { SelfSearchBody, searchView } from "../../../src/self-search";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import listStyles from "./footprint.module.css";
import { ProfileKit } from "./profile-kit";
import { SameAsCard } from "./same-as-card";
import { SelfSearchCard } from "./self-search-card";
import { SiteRow } from "./site-row";

// Asked for on every request: it needs the session, and a change must show at once.
export const dynamic = "force-dynamic";

// "Where recruiters can find you" (NS-555, VIS-001/002): the profile footprint checklist, apart
// from the profile grade's page (NS-554). Every site in priority order with its status in words
// and a link, the ones you set up once marked. Signed out redirects to sign-in; a list that can't
// be read says so. Since NS-559 "Your profile kit" sits above the list, read apart, and since
// NS-560 "Link your profiles together" (sameAs for the candidate's own website) under it, and since
// NS-561 "Search yourself".
export default async function FootprintPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [footprint, kit, contact, selfSearch, prefs, health] = await Promise.all([
    readApi(deps, "/profile/footprint", FootprintBody),
    // Read apart from the checklist, so either one can fail alone (NS-559).
    readApi(deps, "/profile/kit", KitBody),
    // The name for the sameAs snippet (NS-560); unreadable leaves the name out.
    readApi(deps, "/settings/contact", ContactBody),
    // "Search yourself" (NS-561): the reminder and the first job title, each read apart.
    readApi(deps, "/profile/self-search", SelfSearchBody),
    readApi(deps, "/settings/jobs", JobPreferencesBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (footprint.kind === "signed_out") redirect("/sign-in");
  const rows = footprint.kind === "ok" ? knownRows(footprint.body.rows) : [];
  const next = nextStep(rows);
  return (
    <AppShell current="/settings/footprint" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="search" />
            </span>
            <h1>{FOOTPRINT_TITLE}</h1>
          </div>
          {footprint.kind === "unreachable" ? (
            <CantReach />
          ) : footprint.kind !== "ok" ? (
            <Unreadable what="Your list of profiles" />
          ) : (
            <>
              <p className="muted">{FOOTPRINT_INTRO}</p>
              <p>
                {summaryLine(rows)}
                {next === null ? null : ` ${next}`}
              </p>
              <p className="muted">{NEVER_VISITS}</p>
            </>
          )}
        </div>
        {footprint.kind === "unreachable" ? null : (
          <div className={`card ${styles.panel}`}>
            {kit.kind === "ok" ? (
              <ProfileKit
                kit={kit.body}
                links={footprint.kind === "ok" ? linksBlock(rows) : null}
              />
            ) : (
              <Unreadable what="Your profile kit" />
            )}
          </div>
        )}
        {footprint.kind !== "ok" ? null : (
          <div className={`card ${styles.panel}`}>
            <SameAsCard
              result={sameAsSnippet(
                rows,
                contact.kind === "ok" ? (contact.body.contact ?? null) : null,
              )}
            />
          </div>
        )}
        {footprint.kind === "unreachable" ? null : (
          <div className={`card ${styles.panel}`}>
            <SelfSearchCard
              view={searchView(
                contact.kind === "ok"
                  ? { readable: true, name: contact.body.contact ?? null }
                  : { readable: false },
                prefs.kind === "ok" ? prefs.body.values.titles : [],
              )}
              status={selfSearch.kind === "ok" ? selfSearch.body : null}
            />
          </div>
        )}
        {rows.length === 0 ? null : (
          <ol className={listStyles.list}>
            {rows.map((r) => (
              <li key={r.site} className={`card ${styles.panel}`}>
                <SiteRow row={r} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </AppShell>
  );
}
