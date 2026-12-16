"use client";

import { ListChecks } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { unreadableLine } from "../../src/cant-reach";
import { apiFetch } from "../../src/client-fetch";
import {
  COMMON_ERROR,
  type CommonQuestion,
  CommonQuestionsBody,
  type CommonResult,
  commonResult,
  saveCommonAnswer,
} from "../../src/common-questions";
import { answerLimit, answerProblem } from "../../src/typed-answer";
import { RememberChoice } from "./remember-answer";

export function CommonQuestionCard({
  item,
  onSaved,
  reload,
}: {
  item: CommonQuestion;
  onSaved: (result: CommonResult) => void;
  reload: () => void;
}) {
  const [text, setText] = useState("");
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState(false);
  const input = useId();
  const limit = item.maxLength ?? null;
  async function save() {
    if (!consent || saving || stale || done) return;
    const problem = answerProblem(text, limit);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    const result = await saveCommonAnswer(item.id, text);
    setSaving(false);
    if (result.kind === "saved") {
      setDone(true);
      onSaved(result);
      return;
    }
    setError(COMMON_ERROR[result.kind]);
    setConsent(false);
    setStale(result.kind === "changed" || result.kind === "unknown");
  }
  if (done) return null;
  return (
    <details className="border-t border-hairline py-1">
      <summary className="flex min-h-(--tap) items-center gap-2 text-row font-semibold">
        <span className="min-w-0 grow wrap-anywhere">{item.scope}</span>
        <span className="shrink-0 rounded-full bg-queue-wash px-2 py-1 text-sub text-queue">
          {item.jobs.length} jobs
        </span>
      </summary>
      <div className="mb-3 mt-1">
        <p className="m-0 text-sub text-muted">Open a job to answer just for that role.</p>
        <ul className="m-0 flex list-none flex-wrap gap-x-4 p-0">
          {item.jobs.map((job) => (
            <li className="min-w-0" key={job.applicationId}>
              <Link
                className="inline-flex min-h-(--tap) items-center text-sub wrap-anywhere"
                href={`/pipeline/${job.applicationId}`}
              >
                {job.company || "Unknown company"} · {job.jobTitle || "Untitled job"}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <form
        className="application-answer mb-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="wrap-anywhere" htmlFor={input}>
          {item.question}
        </label>
        {item.options ? (
          <select
            id={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={saving || stale}
          >
            <option value="">Choose an answer</option>
            {item.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : (
          <textarea
            id={input}
            rows={2}
            maxLength={answerLimit(limit)}
            value={text}
            disabled={saving || stale}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        <RememberChoice
          scope={item.scope}
          count={item.jobs.length}
          hint={item.hint}
          checked={consent}
          onChange={setConsent}
          disabled={saving || stale}
        />
        <button
          type="submit"
          className="secondary"
          aria-busy={saving}
          disabled={!consent || saving || stale || !text.trim()}
        >
          {saving ? "Saving…" : `Save for ${item.jobs.length} jobs and future matches`}
        </button>
        <p role="status">{error}</p>
        {stale ? (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setStale(false);
              setError(null);
              reload();
            }}
          >
            Check for changes
          </button>
        ) : null}
      </form>
    </details>
  );
}

// Load only when the group is on screen. A successful answer in quick view
// changes the same set, so re-read it as well. The endpoint rechecks every save.
export function CommonQuestions({ hideEmpty = false }: { hideEmpty?: boolean }) {
  const [items, setItems] = useState<CommonQuestion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<CommonResult | null>(null);
  const request = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    request.current?.abort();
    const ctl = new AbortController();
    request.current = ctl;
    try {
      const res = await apiFetch("/api/applications/common-questions", {
        cache: "no-store",
        signal: ctl.signal,
      });
      const parsed = res.ok ? CommonQuestionsBody.safeParse(await res.json()) : null;
      if (ctl.signal.aborted) return;
      if (parsed?.success) setItems(parsed.data.items);
      setFailed(!parsed?.success);
    } catch {
      if (!ctl.signal.aborted) setFailed(true);
    }
  }, []);
  useEffect(() => {
    window.addEventListener("ns:changed", reload);
    void reload();
    return () => {
      request.current?.abort();
      window.removeEventListener("ns:changed", reload);
    };
  }, [reload]);
  if (hideEmpty && !items?.length && !saved && !failed) return null;
  return (
    <section
      id="common"
      aria-labelledby="common-heading"
      className="min-w-0 rounded-(--radius-card) border border-hairline bg-surface p-4"
    >
      <h2 id="common-heading" className="m-0 flex items-center gap-2 text-row">
        <ListChecks aria-hidden="true" size={19} className="text-queue" />
        Questions in common
      </h2>
      <div role="status" className="text-sub">
        {saved ? <p className="text-sent">{commonResult(saved)}</p> : null}
        {failed ? (
          <p>
            {unreadableLine("Questions in common")}{" "}
            <button className="secondary" type="button" onClick={reload}>
              Try again
            </button>
          </p>
        ) : !items ? (
          <p className="mb-0 text-muted">Checking your jobs…</p>
        ) : items.length === 0 ? (
          <p className="mb-0 text-muted">No shared questions right now.</p>
        ) : null}
      </div>
      {items?.length ? (
        <>
          <p className="mt-1 text-sub text-muted">
            Answer once for matching jobs. Northstar will try each one again. Your rules for sending
            still apply.
          </p>
          {items.map((item) => (
            <CommonQuestionCard key={item.id} item={item} onSaved={setSaved} reload={reload} />
          ))}
        </>
      ) : null}
      {saved || items?.length ? (
        <Link className="inline-flex min-h-(--tap) items-center text-sub" href="/settings/answers">
          Manage saved answers
        </Link>
      ) : null}
    </section>
  );
}
