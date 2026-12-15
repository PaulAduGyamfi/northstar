import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  AccountsBody,
  accountRows,
  ConsentsBody,
  MARKETING_NOTE,
  noticeRows,
  PolicyBody,
} from "../../../src/accounts";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { accountName } from "../../../src/plain-words";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { ConsentPolicyForm } from "./consent-policy-form";
import { MarkMineForm } from "./mark-mine-form";
import { NoticeText } from "./notice-text";
import { RevealButton } from "./reveal-button";

// Asked for on every request: account statuses change as the gateway works, and it needs Paul's session.
export const dynamic = "force-dynamic";

// Settings → Job site accounts (NS-198, ACC-001, ACC-008; plain words since NS-303): each
// employer account and its status in words, the consent policy, and the notices accepted for
// Paul. Never an account email; a password only when Paul reveals it with a fresh passkey check
// (NS-246), and a notice's text only on request.
// Signed out redirects to sign-in.
export default async function AccountsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [accounts, policy, consents, health] = await Promise.all([
    readApi(deps, "/accounts", AccountsBody),
    readApi(deps, "/settings/consent-policy", PolicyBody),
    readApi(deps, "/accounts/consents", ConsentsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (accounts.kind === "signed_out") redirect("/sign-in");
  // The API is down: say so and show nothing else (web.md), as the pipeline page does.
  if (accounts.kind === "unreachable") {
    return (
      <AppShell current="/settings/accounts" health={dotStatus(health)}>
        <div className="card">
          <h1>Job site accounts</h1>
          <CantReach />
        </div>
      </AppShell>
    );
  }
  const rows = accounts.kind === "ok" ? accountRows(accounts.body.items) : [];
  const notices = consents.kind === "ok" ? noticeRows(consents.body.items) : [];
  return (
    <AppShell current="/settings/accounts" health={dotStatus(health)}>
      <div className="card">
        <h1>Job site accounts</h1>
        <p className="muted">
          Job site accounts Northstar made for you, and the ones you told it are yours. Passwords
          stay locked away. You can see one with your passkey.
        </p>
        {accounts.kind !== "ok" ? (
          <Unreadable what="Your job site accounts" />
        ) : rows.length === 0 ? (
          <p className="muted">
            None yet. When an application needs you to sign up on a job site, Northstar makes the
            account and it shows here.
          </p>
        ) : (
          <ul className="switch-list">
            {rows.map((r) => (
              <li key={r.key}>
                <div className={styles.rowDetails}>
                  <strong>{accountName(r.key)}</strong>
                  <span className="status-label">{r.status}</span>
                  <span className="muted">{r.mine ? r.added : `${r.added}, ${r.changed}`}</span>
                </div>
                {r.reveal ? <RevealButton tenantKey={r.key} /> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="card">
        <h2>Accounts you already have</h2>
        <MarkMineForm />
      </div>
      <div className="card">
        <h2>When a job site asks you to agree to its terms</h2>
        {policy.kind === "ok" ? (
          <ConsentPolicyForm current={policy.body.policy} />
        ) : (
          <Unreadable what="Your choice" />
        )}
        <p className="muted">{MARKETING_NOTE}</p>
      </div>
      <div className="card">
        <h2>Terms you agreed to</h2>
        {consents.kind !== "ok" ? (
          <Unreadable what="The terms you agreed to" />
        ) : notices.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul className="switch-list">
            {notices.map((n) => (
              <li key={n.recordId}>
                <span>
                  {n.kind} from {accountName(n.tenant)}
                </span>
                <span className="muted">agreed {n.accepted}</span>
                {n.link ? (
                  <a href={n.link} target="_blank" rel="noopener noreferrer">
                    Open it
                  </a>
                ) : null}
                <NoticeText recordId={n.recordId} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
