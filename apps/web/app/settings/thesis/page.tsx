import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { ThesisBody } from "../../../src/thesis-settings";
import styles from "../profile-settings.module.css";
import { HeadlineCard } from "./headline-card";
import { ThesisForm } from "./thesis-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Your one-line summary" on Settings (NS-324 slice 2c, DX-009): what `profile thesis set` and
// `profile thesis show` do, as a form. Signed out redirects to sign-in.
export default async function ThesisSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [thesis, health] = await Promise.all([
    readApi(deps, "/profile/thesis", ThesisBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (thesis.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/thesis" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="sparkle" />
            </span>
            <h1>Your one-line summary</h1>
          </div>
          {thesis.kind !== "ok" ? (
            <Unreadable what="Your summary" unreachable={thesis.kind === "unreachable"} />
          ) : !thesis.body.hasResume ? (
            <p>
              Add your resume first. Then you can pick the lines that back up your summary.{" "}
              <Link href="/settings/resume" className={styles.resumeLink}>
                Add your resume <Icon name="arrow" />
              </Link>
            </p>
          ) : (
            <p className="muted">
              Say who you are and what you're best at in one sentence. Every number and name in it
              must come from a line you tick.
            </p>
          )}
        </div>
        {thesis.kind === "ok" && thesis.body.hasResume ? (
          <div className={`card ${styles.panel} ${styles.thesis}`}>
            {/* Keyed on the resume's lines, so a refresh after a re-import starts the form afresh. */}
            <ThesisForm key={thesis.body.lines.map((l) => l.id).join(",")} view={thesis.body} />
          </div>
        ) : null}
        {thesis.kind === "ok" && thesis.body.hasResume && thesis.body.headline !== null ? (
          <div className={`card ${styles.panel}`}>
            <HeadlineCard headline={thesis.body.headline} />
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
