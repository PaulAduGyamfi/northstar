import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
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
      <div className="card">
        <h1>Your resume</h1>
        {health.kind === "unreachable" ? (
          <CantReach />
        ) : (
          <>
            <p className="muted">
              Northstar builds every application from your resume. It only uses what your resume
              says. Adding a newer one replaces the old one.
            </p>
            <ResumeUpload />
          </>
        )}
      </div>
    </AppShell>
  );
}
