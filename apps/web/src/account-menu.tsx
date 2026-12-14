import { AddPasskey } from "../app/add-passkey";
import { SignOutButton } from "../app/sign-out-button";
import { ThemeSwitcher } from "../app/theme-toggle";
import { Icon } from "./icons";

// The sign-in menu in the top bar (NS-340): a round picture with its word, "Sign out", that opens Add a
// passkey, look preference, and Sign out, on every page. A disclosure, so it works without script and with the
// keyboard. It says what it holds and no longer links to Account, which the dock's tab already
// opens (#574 item 18: an unlabelled picture that seemed to repeat Account).
// "Sign out", not "Sign-in": Paul is signed in already, and a "Sign-in" button read as a call
// to sign in (review of slice 4m).
export const SIGN_IN_WORD = "Sign out";

export function AccountMenu() {
  return (
    <details className="account-menu">
      <summary>
        <span className="avatar avatar-me" aria-hidden="true">
          <Icon name="user" />
        </span>
        <span className="account-menu-word">{SIGN_IN_WORD}</span>
      </summary>
      <div className="account-menu-panel card">
        <p className="eyebrow">Look</p>
        <ThemeSwitcher />
        <p className="eyebrow account-panel-divider">Your sign-in</p>
        <div className="account-actions">
          <AddPasskey />
          <SignOutButton />
        </div>
      </div>
    </details>
  );
}
