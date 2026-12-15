"use client";

import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { apiFetch } from "../../src/client-fetch";
import { safeLink } from "../../src/jobs";

// Only the person looking at the job can supply a missing destination.
// A saved link is a bookmark, never permission to submit an application.
export function CompanyLink({
  postingId,
  url,
  onEdit,
}: {
  postingId: string;
  url: string | null;
  onEdit: (postingId: string, open: boolean) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const details = useRef<HTMLDetailsElement>(null);
  const link = saved ?? url;

  async function save(value: string) {
    setBusy(true);
    setProblem("");
    try {
      const res = await apiFetch("/api/jobs/linkedin/company-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ postingId, url: value.trim() }),
      });
      if (res.status === 400) {
        setProblem("Use a secure link to the job on the company’s site.");
        return;
      }
      if (res.status === 404) {
        setProblem("This listing changed. Refresh Jobs to see its current status.");
        return;
      }
      if (!res.ok) throw new Error("SaveFailed");
      const body = await res.json();
      const next = typeof body?.url === "string" && safeLink(body.url);
      if (!next) throw new Error("SaveFailed");
      setSaved(next);
      if (details.current) {
        details.current.open = false;
        details.current.querySelector("summary")?.focus({ preventScroll: true });
      }
    } catch {
      setProblem("Couldn’t save this link. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer">
          Open company posting
        </a>
      )}
      <details
        ref={details}
        onToggle={(event) => onEdit(postingId, event.currentTarget.open)}
        className="job-list-why min-w-0 open:w-full"
      >
        <summary>
          {link ? "Edit company link" : "Add company link"}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <form
          className="add-job"
          onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get("url");
            if (!busy && typeof value === "string") void save(value);
          }}
        >
          <label>
            Company job link
            <input
              name="url"
              type="url"
              required
              maxLength={8192}
              autoComplete="off"
              disabled={busy}
              defaultValue={link ?? ""}
            />
          </label>
          <p className="muted">Paste the job link or copy it from the Apply button on LinkedIn.</p>
          <button className="secondary" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save link"}
          </button>
          {problem && <p role="alert">{problem}</p>}
        </form>
      </details>
    </>
  );
}
