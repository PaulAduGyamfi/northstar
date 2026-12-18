import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { jobPage } from "../../../src/job-page";
import {
  AT_APPLICATIONS_HEADING,
  COME_BACK,
  CONTACTS_HOW,
  FORMER_HEADING,
  LINKEDIN_HOW,
  moreLine,
  NETWORK_HEADING,
  NETWORK_INTRO,
  NETWORK_KEEPS,
  NETWORK_SENDS,
  NetworkView,
  NO_FORMER,
  NONE_AT_APPLICATIONS,
} from "../../../src/network";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { PeopleRows } from "../../network-people";
import styles from "../profile-settings.module.css";
import { NetworkForm } from "./network-form";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings → People you know (NS-531, OUT-003): add LinkedIn connections or contacts, see who
// works at the companies Paul is applying to and at his past employers, and forget anyone.
// Signed out redirects to sign-in; an unreachable API shows nothing else (web.md).
export default async function NetworkSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [health, view] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/network", NetworkView),
  ]);
  if (health.kind === "signed_out" || view.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/network" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="inbox" />
            </span>
            <h1>{NETWORK_HEADING}</h1>
          </div>
          {health.kind === "unreachable" ? (
            <CantReach />
          ) : (
            <>
              <p className="muted">{NETWORK_INTRO}</p>
              <p className="muted">{NETWORK_KEEPS}</p>
              <p className="muted">{NETWORK_SENDS}</p>
            </>
          )}
        </div>
        {health.kind === "unreachable" ? null : view.kind !== "ok" ? (
          <div className={`card ${styles.panel}`}>
            <Unreadable what="People you know" unreachable={view.kind === "unreachable"} />
          </div>
        ) : (
          <>
            <div className={`card ${styles.panel}`}>
              <p className="muted">{LINKEDIN_HOW}</p>
              <p className="muted">{CONTACTS_HOW}</p>
              <NetworkForm lists={view.body.lists} />
              <p className="muted">{COME_BACK}</p>
            </div>
            <section className={`card ${styles.panel}`} aria-labelledby="at-applications">
              <h2 id="at-applications">{AT_APPLICATIONS_HEADING}</h2>
              {view.body.atApplications.length === 0 ? (
                <p className="muted">{NONE_AT_APPLICATIONS}</p>
              ) : (
                view.body.atApplications.map((c) => (
                  <div key={c.jobId}>
                    <h3>
                      <Link href={jobPage(c.jobId)}>{c.company}</Link>
                    </h3>
                    <PeopleRows people={c.people} label={c.company} />
                    {moreLine(c.people.length, c.total) === null ? null : (
                      <p className="muted">{moreLine(c.people.length, c.total)}</p>
                    )}
                  </div>
                ))
              )}
            </section>
            <section className={`card ${styles.panel}`} aria-labelledby="former-colleagues">
              <h2 id="former-colleagues">{FORMER_HEADING}</h2>
              {view.body.former.total === 0 ? (
                <p className="muted">{NO_FORMER}</p>
              ) : (
                <>
                  <PeopleRows people={view.body.former.people} label={FORMER_HEADING} />
                  {moreLine(view.body.former.people.length, view.body.former.total) ===
                  null ? null : (
                    <p className="muted">
                      {moreLine(view.body.former.people.length, view.body.former.total)}
                    </p>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
