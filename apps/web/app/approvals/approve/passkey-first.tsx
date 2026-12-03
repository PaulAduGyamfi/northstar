"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { signInWithPasskey } from "../../../src/passkey";

// Signed out, the approve page asks for Paul's passkey first (NS-325: a passkey only when signed
// out), through the existing sign-in. It signs him in and nothing else: the page then shows the job,
// and only his press of the button naming it approves.
export function PasskeyFirst() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => {
    setPasskeys(typeof window.PublicKeyCredential === "function");
  }, []);

  async function signIn() {
    setBusy(true);
    setError(null);
    const outcome = await signInWithPasskey(navigator.credentials);
    setBusy(false);
    // The same page again, now signed in: it reads the request and shows the job.
    if (outcome.ok) router.refresh();
    else setError(outcome.message);
  }

  return (
    <div>
      {passkeys ? (
        <button type="button" className="primary" onClick={() => void signIn()} disabled={busy}>
          Sign in with your passkey
        </button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <p>
        <Link href="/sign-in">Sign in another way</Link>
      </p>
    </div>
  );
}
