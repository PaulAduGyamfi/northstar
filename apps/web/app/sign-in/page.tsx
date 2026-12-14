import { ThemeQuickButton } from "../theme-toggle";
import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return (
    <main className="page sign-in-page">
      <div className="sign-in-stage">
        <div className="sign-in-top">
          <div className="sign-in-brand">
            <svg className="brand-mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
              <rect width="36" height="36" rx="9" className="brand-tile" />
              <path
                d="M18 7.5l2.4 8.1L28.5 18l-8.1 2.4L18 28.5l-2.4-8.1L7.5 18l8.1-2.4z"
                className="brand-star"
              />
            </svg>
            <span>Northstar</span>
          </div>
          <ThemeQuickButton />
        </div>
        <div className="card sign-in-card">
          <h1>Sign in to Northstar</h1>
          <p className="muted">
            Use a passkey you added, or paste your sign-in key. Northstar checks it and never keeps
            it.
          </p>
          <SignInForm />
        </div>
      </div>
    </main>
  );
}
