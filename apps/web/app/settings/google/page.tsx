import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { GoogleBody, NOT_SET_UP_LINES, resultLine } from "../../../src/google-connect";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { GoogleControls } from "./google-controls";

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
  const [google, health] = await Promise.all([
    readApi(deps, "/settings/google", GoogleBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (google.kind === "signed_out") redirect("/sign-in");
  const raw = (await searchParams).result;
  const result = resultLine(typeof raw === "string" ? raw : undefined);
  return (
    <AppShell current="/settings/google" health={dotStatus(health)}>
      <div className="card">
        <h1>Gmail and Calendar</h1>
        {google.kind === "unreachable" ? (
          // The API is down: say so and show nothing else (web.md).
          <CantReach />
        ) : google.kind !== "ok" ? (
          <Unreadable what="Your Gmail and Calendar sign-in" />
        ) : (
          <>
            {result !== null ? (
              <p className={result.ok ? "muted" : "error"} role={result.ok ? "status" : "alert"}>
                {result.line}
              </p>
            ) : null}
            <GoogleControls state={google.body} />
            {!google.body.canConnect && google.body.status !== "connected" ? (
              <div className="muted">
                {NOT_SET_UP_LINES.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
