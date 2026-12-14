import { ShieldCheck } from "lucide-react";
import { ThemeSwitch } from "../../src/theme-switch";
import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return (
    <main className="welcome">
      <ThemeSwitch />
      <div className="welcome-panel">
        <div className="flight" aria-hidden="true" />
        <section className="welcome-form">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            Northstar
          </div>
          <h1>Welcome back</h1>
          <p className="muted">Sign in to check your matches and applications.</p>
          <SignInForm />
          <small>
            <ShieldCheck size={17} aria-hidden="true" />
            Northstar checks your key without storing it.
          </small>
        </section>
      </div>
    </main>
  );
}
