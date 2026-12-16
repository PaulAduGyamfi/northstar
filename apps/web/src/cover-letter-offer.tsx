"use client";
import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "./client-fetch";
import { COVER_LETTER_HREF } from "./cover-letter";

export function CoverLetterOffer() {
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  async function dismiss() {
    setState("busy");
    try {
      const res = await apiFetch("/api/profile/cover-letter/offer/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      setState(res.ok && (await res.json()).dismissed === true ? "done" : "error");
    } catch {
      setState("error");
    }
  }
  if (state === "done") return null;
  return (
    <aside className="card">
      <Link href={COVER_LETTER_HREF}>Add your own cover letter</Link>{" "}
      <button type="button" disabled={state === "busy"} onClick={dismiss}>
        Not now
      </button>
      {state === "error" && <p role="alert">Couldn’t save your choice. Try again.</p>}
    </aside>
  );
}
