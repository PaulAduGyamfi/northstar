import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CantReach } from "../../../src/cant-reach";
import { DISCOVERY_NOTE, WatchesBody } from "../../../src/company-watch";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { AddCompany, WatchList } from "./companies-form";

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
      <div className="card">
        <h1>Companies to watch</h1>
        {watches.kind === "unreachable" ? (
          // The API is down: say so and show nothing else (web.md).
          <CantReach />
        ) : watches.kind !== "ok" ? (
          <p className="muted">Your companies can't be read right now.</p>
        ) : (
          <>
            <p className="muted">
              Northstar checks these companies' job lists for new jobs and tells you about fresh
              ones that fit.
            </p>
            <p className="muted">{DISCOVERY_NOTE}</p>
            <AddCompany />
            <WatchList watches={watches.body.watches} />
          </>
        )}
      </div>
    </AppShell>
  );
}
