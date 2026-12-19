"use client";

import { useState } from "react";
import { apiFetch, isTimeout } from "../../../../src/client-fetch";
import {
  COPIED,
  COPY_FAILED,
  citesLine,
  DRAFT_LABEL,
  DRAFT_NOTE,
  DRAFT_TIMEOUT_MS,
  DRAFTING_LABEL,
  DraftedBody,
  draftProblem,
  TIMED_OUT,
} from "../../../../src/profile-copy";

// "Draft it" on one of the Profile grade's text fixes (NS-558 slice 2, GRD-003): asks the API for
// a draft only on Paul's press and shows it as text with a Copy button. It is held in this
// component only, never stored, and nothing is sent: Paul pastes it himself (ADR-0003). A per-item
// form, so its button is never `.primary` (web.md).
export function DraftFix({ kind }: { kind: "linkedin_about" | "github_readme" }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ text: string; cites: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function ask() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(
        "/api/profile/grade/draft",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind }),
        },
        fetch,
        DRAFT_TIMEOUT_MS,
      );
      const reply: unknown = await res.json().catch(() => null);
      const drafted = res.ok ? DraftedBody.safeParse(reply) : null;
      if (drafted?.success) {
        setDraft(drafted.data);
      } else {
        const code =
          typeof reply === "object" && reply !== null && "error" in reply
            ? String((reply as { error: unknown }).error)
            : null;
        setMessage(draftProblem(code));
      }
    } catch (caught) {
      setMessage(isTimeout(caught) ? TIMED_OUT : draftProblem(null));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(COPIED);
    } catch {
      setMessage(COPY_FAILED);
    }
  }

  return (
    <div className="draft-fix">
      {draft !== null ? (
        <>
          <p className="muted">{DRAFT_NOTE}</p>
          <p>{draft.text}</p>
          <p className="muted">{citesLine(draft.cites)}</p>
          <button type="button" className="secondary" onClick={() => void copy(draft.text)}>
            Copy
          </button>
        </>
      ) : (
        <button type="button" className="secondary" disabled={busy} onClick={() => void ask()}>
          {busy ? DRAFTING_LABEL : DRAFT_LABEL}
        </button>
      )}
      <p className="muted" role="status">
        {message ?? ""}
      </p>
    </div>
  );
}
