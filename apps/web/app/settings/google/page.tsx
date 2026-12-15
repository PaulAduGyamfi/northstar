import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  GoogleBody,
  NOT_SET_UP_LINES,
  resultLine,
  WRITE_NOT_SET_UP_LINES,
  writeResultLine,
} from "../../../src/google-connect";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { GoogleControls } from "./google-controls";
import googleStyles from "./google-settings.module.css";

// Asked for on every request: it needs Paul's session, and Google's answer must show at once.
export const dynamic = "force-dynamic";

// Settings → "Gmail and Calendar" (NS-320 slice 2, ADR-0040): connect once so Northstar can read
// job email and interview invites by itself, or disconnect. Google sends Paul back here with a
// fixed result code, which the page words; an unknown code shows nothing.
export default async function GoogleSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [google, writes, health] = await Promise.all([
    readApi(deps, "/settings/google", GoogleBody),
    // The second sign-in (NS-415): drafts and prep time. Read apart, so it fails alone.
    readApi(deps, "/settings/google/writes", GoogleBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (google.kind === "signed_out") redirect("/sign-in");
  const params = await searchParams;
  const raw = params.result;
  const result = resultLine(typeof raw === "string" ? raw : undefined);
  const rawWrites = params.writes;
  const writesResult = writeResultLine(typeof rawWrites === "string" ? rawWrites : undefined);
  return (
    <AppShell current="/settings/google" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="calendar" />
            </span>
            <h1>Gmail and Calendar</h1>
          </div>
          {google.kind === "unreachable" ? (
            // The API is down: say so and show nothing else (web.md).
            <CantReach />
          ) : google.kind !== "ok" ? (
            <Unreadable what="Your Gmail and Calendar sign-in" />
          ) : null}
        </div>
        {google.kind === "ok" ? (
          <div className={`card ${styles.panel} ${googleStyles.connection}`}>
            {result !== null ? (
              <p
                className={`${googleStyles.result} ${result.ok ? "muted" : "error"}`}
                role={result.ok ? "status" : "alert"}
              >
                {result.line}
              </p>
            ) : null}
            <div id="google-reads">
              <GoogleControls state={google.body} />
            </div>
            {!google.body.canConnect && google.body.status !== "connected" ? (
              <div className={`muted ${googleStyles.setup}`}>
                {NOT_SET_UP_LINES.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <section className={`card ${styles.panel}`} aria-labelledby="google-in-app">
          <h2 id="google-in-app">Where updates appear</h2>
          <p className="muted">
            Job email is grouped with its application. Interview invites appear with your interview
            plans.
          </p>
          <p>
            <Link href="/inbox" className="link-arrow">
              Go to job email
            </Link>
          </p>
          <p>
            <Link href="/interviews" className="link-arrow">
              Go to interviews
            </Link>
          </p>
        </section>
        {google.kind === "ok" ? (
          <div className={`card ${styles.panel} ${googleStyles.connection}`}>
            <h2 id="google-writes">Drafts and prep time</h2>
            {writes.kind !== "ok" ? (
              <Unreadable what="This sign-in" />
            ) : (
              <>
                {writesResult !== null ? (
                  <p
                    className={`${googleStyles.result} ${writesResult.ok ? "muted" : "error"}`}
                    role={writesResult.ok ? "status" : "alert"}
                  >
                    {writesResult.line}
                  </p>
                ) : null}
                <GoogleControls state={writes.body} grant="write" />
                {!writes.body.canConnect && writes.body.status !== "connected" ? (
                  <div className={`muted ${googleStyles.setup}`}>
                    {WRITE_NOT_SET_UP_LINES.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
