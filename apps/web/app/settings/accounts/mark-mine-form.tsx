"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MARK_INTRO, MARK_LIMIT, markProblem, markWords, NOT_SAVED } from "../../../src/accounts";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";

// "I already have an account here" (NS-322 slice 5): one link field and a Save button, by
// keyboard as well as pointer. It goes only through the API's session endpoint, which reads the
// link's site and never opens it; the browser doesn't either.
export function MarkMineForm() {
  const router = useRouter();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    const problem = markProblem(link);
    if (problem) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/accounts/mine", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ link: link.trim() }),
      });
      const body: unknown = await res.json().catch(() => null);
      const code =
        res.ok && body && typeof body === "object" && "result" in body
          ? String(body.result)
          : body && typeof body === "object" && "error" in body
            ? String(body.error)
            : "";
      setMessage(
        code === "not_an_account_site"
          ? "Use a Workday or Oracle job link, or a link to an employer site listed above."
          : markWords(code),
      );
      if (res.ok) {
        setLink("");
        router.refresh();
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : NOT_SAVED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="muted">{MARK_INTRO}</p>
      <label htmlFor="mine-link">Link to the job site</label>
      <input
        id="mine-link"
        className="field"
        type="text"
        inputMode="url"
        autoComplete="off"
        maxLength={MARK_LIMIT}
        value={link}
        onChange={(e) => setLink(e.target.value)}
      />
      <button type="submit" disabled={busy || link.trim() === ""}>
        I already have an account here
      </button>
      {/* One message area that stays mounted. */}
      <p role="status">{message}</p>
    </form>
  );
}
