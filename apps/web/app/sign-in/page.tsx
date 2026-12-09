import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return (
    <main className="page sign-in-page">
      <div className="card">
        <h1>Sign in to Northstar</h1>
        <p className="muted">
          Use a passkey you added, or paste your sign-in key. Northstar checks it and never keeps
          it.
        </p>
        <SignInForm />
      </div>
    </main>
  );
}
