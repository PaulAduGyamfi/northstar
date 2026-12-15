import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { FactsBody } from "../../../src/facts-settings";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { FactsForm } from "./facts-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Your past jobs" on Settings (NS-324 slice 2b, DX-011): what `profile facts set` does, as a
// form. Signed out redirects to sign-in.
export default async function FactsSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [facts, health] = await Promise.all([
    readApi(deps, "/profile/facts", FactsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (facts.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/facts" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="briefcase" />
            </span>
            <h1>Your past jobs</h1>
          </div>
          {facts.kind !== "ok" ? (
            <Unreadable what="Your past jobs" unreachable={facts.kind === "unreachable"} />
          ) : (
            <p className="muted">
              {facts.body.resumeDraft?.length
                ? "We filled in your jobs from your resume. Edit or remove any job, then save the list."
                : "Save your job titles and dates as your employers recorded them. Uploading a resume keeps your saved list."}
            </p>
          )}
        </div>
        {facts.kind !== "ok" ? null : (
          <div className={`card ${styles.panel} ${styles.facts}`}>
            <FactsForm
              positions={
                facts.body.positions.length ? facts.body.positions : (facts.body.resumeDraft ?? [])
              }
            />
          </div>
        )}
      </div>
    </AppShell>
  );
}
