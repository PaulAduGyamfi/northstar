import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { DocumentReadiness } from "../../../src/document-readiness";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { ResumeUpload } from "./resume-upload";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings → Your resume (NS-299): add a resume from a file instead of a terminal command.
// Signed out redirects to sign-in; an unreachable API shows nothing else (web.md).
export default async function ResumeSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const health = await readApi(deps, "/system/health", HealthBody);
  if (health.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/resume" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="inbox" />
            </span>
            <h1>Your resume</h1>
          </div>
          {health.kind === "unreachable" ? (
            <CantReach />
          ) : (
            <p className="muted">
              Northstar saves your PDF or Word document locally. It changes wording only when it can
              verify the layout. If it can’t, it sends your file as is. This includes any comments
              and hidden details. Upload a clean copy once if you added your resume before this
              feature. New applications use the latest upload.
            </p>
          )}
        </div>
        {health.kind === "unreachable" ? null : (
          <div className={`card ${styles.panel} ${styles.resume}`}>
            <DocumentReadiness />
            <ResumeUpload />
          </div>
        )}
      </div>
    </AppShell>
  );
}
