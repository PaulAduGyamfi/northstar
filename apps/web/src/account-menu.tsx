import Link from "next/link";
import { AddPasskey } from "../app/add-passkey";
import { SignOutButton } from "../app/sign-out-button";
import { Icon } from "./icons";

// The account menu in the top bar (NS-340): one round picture that opens Add a passkey and Sign
// out, on every page. A disclosure, so it works without script and with the keyboard.
export function AccountMenu() {
  return (
    <details className="account-menu">
      <summary>
        <span className="avatar avatar-me" aria-hidden="true">
          <Icon name="user" />
        </span>
        <span className="visually-hidden">Your account</span>
      </summary>
      <div className="account-menu-panel card">
        <p className="eyebrow">Your account</p>
        <div className="account-actions">
          <Link href="/settings" className="secondary">
            Settings
          </Link>
          <AddPasskey />
          <SignOutButton />
        </div>
      </div>
    </details>
  );
}
