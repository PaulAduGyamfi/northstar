"use client";

import { Plus, Settings2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ADD_BUTTON,
  ADD_JOB_HEADING,
  ADD_JOB_TIMEOUT_MS,
  type Added,
  AddedBody,
  addBody,
  addedView,
  addFailedWords,
  LINK_LABEL,
  SAVING,
  SEE_IT,
  TEXT_LABEL,
} from "../../src/add-job";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { JobGrade } from "../../src/job-grade";
import { QueueButton } from "./queue-button";

// "Paste a job link" (NS-323): one box for the link and one button. When the server asks for the
// job description (a sign-in site, or a site Northstar doesn't open), a second box appears for it.
// Everything goes through POST /jobs/add, behind Paul's session; the answer shows in plain words.
// `main`: whether its button is the page's one main button (#574); otherwise it is secondary.
export function AddJobForm({ main }: { main: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [askText, setAskText] = useState<string | null>(null);
  const [result, setResult] = useState<Added | null>(null);
  const view = result && addedView(result);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      const res = await apiFetch(
        "/api/jobs/add",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: addBody(url, text),
        },
        fetch,
        ADD_JOB_TIMEOUT_MS,
      );
      if (!res.ok) {
        setProblem(addFailedWords(res.status));
        return;
      }
      const parsed = AddedBody.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        setProblem(addFailedWords(500));
        return;
      }
      const next = addedView(parsed.data);
      if (next.kind === "needs_text") {
        setAskText(next.line);
        return;
      }
      setResult(parsed.data);
      if (next.kind === "saved") {
        // Ready for the next one; the list below picks the new job up.
        setUrl("");
        setText("");
        setAskText(null);
        router.refresh();
      }
    } catch (caught) {
      setProblem(isTimeout(caught) ? TIMED_OUT_MESSAGE : addFailedWords(0));
    } finally {
      setBusy(false);
    }
  }

  const canSend = url.trim() !== "" && (askText === null || text.trim() !== "");
  return (
    <form
      className="add-job"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) void add();
      }}
    >
      <h2>{ADD_JOB_HEADING}</h2>
      <label>
        {LINK_LABEL}
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          maxLength={2048}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      {askText === null ? null : (
        <>
          <p>{askText}</p>
          <label>
            {TEXT_LABEL}
            <textarea
              rows={8}
              maxLength={20_000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </>
      )}
      <button type="submit" className={main ? "primary" : "secondary"} disabled={busy || !canSend}>
        {busy ? SAVING : ADD_BUTTON}
      </button>
      {/* One message area that stays mounted, so a screen reader hears each answer. */}
      <div role="status">
        {problem === null ? null : <p>{problem}</p>}
        {view === null ? null : view.kind === "problem" ? (
          <p>{view.line}</p>
        ) : view.kind === "saved" ? (
          <>
            <div className="added-summary">
              <div>
                {view.lines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              {result?.fit && !result.draft && (
                <span aria-hidden="true">
                  <JobGrade score={result.fit.score} band={result.fit.band} />
                </span>
              )}
            </div>
            {/* Where the job went (NS-338): its own row in Jobs, opened and marked there. */}
            {view.seeIt === null ? null : (
              <p>
                <a className="link-arrow" href={view.seeIt}>
                  {SEE_IT}
                </a>
              </p>
            )}
          </>
        ) : null}
      </div>
      {/* Outside the status area: the button has its own, and two nested ones read twice. */}
      {view?.kind === "saved" && view.offerPrepare && view.jobId !== null ? (
        <QueueButton jobId={view.jobId} label="the job you added" />
      ) : null}
    </form>
  );
}

export function JobsHeader({ title, canAdd }: { title: string; canAdd: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="jobs-heading">
        <h1>{title}</h1>
        <div className="job-tools">
          <Link href="/settings/jobs">
            <Settings2 size={16} aria-hidden="true" />
            Job preferences
          </Link>
          {canAdd && (
            <button
              className="job-add-toggle"
              type="button"
              aria-controls="job-intake"
              aria-expanded={adding}
              onClick={() => setAdding(!adding)}
            >
              {adding ? <X size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              Add a job
            </button>
          )}
        </div>
      </div>
      {canAdd && (
        <div className="job-intake" id="job-intake" hidden={!adding}>
          <AddJobForm main={false} />
        </div>
      )}
    </>
  );
}
