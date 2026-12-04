"use client";

import { apiFetch } from "../src/client-fetch";

// Ends the session at the API (which clears the cookie), then goes to sign-in. A full page change,
// so nothing from the signed-in pages stays in memory (and it needs no router: it sits in the shell
// on every page, NS-340).
export function SignOutButton() {
  async function signOut() {
    await apiFetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => undefined);
    window.location.replace("/sign-in");
  }
  return (
    <button type="button" className="secondary" onClick={signOut}>
      Sign out
    </button>
  );
}
