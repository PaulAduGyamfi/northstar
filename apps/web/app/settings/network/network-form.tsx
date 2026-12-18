"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  ADD_LABEL,
  FORGET_ALL_LABEL,
  FORGET_LIST_LABEL,
  FORGET_SURE,
  fileProblem,
  forgotWords,
  importErrorWords,
  KEEP_LABEL,
  listLine,
  NETWORK_ACCEPT,
  NetworkResult,
  type NetworkView,
  NOBODY_YET,
  resultLines,
  SENDING,
  YES_FORGET,
} from "../../../src/network";
import { REACH_FAILED } from "../../../src/plain-words";

type Forget = { scope: "list"; kind: "linkedin" | "contacts" } | { scope: "all" };

// "People you know" (NS-531): add a file, see each list's count, forget a list or everyone. The
// file's text stays in this page's memory only while it is sent; nothing from it is shown back
// but counts and the lines a problem is on. After a change the page reads itself again from the
// server, so what it shows is what is stored.
export function NetworkForm({ lists }: { lists: NetworkView["lists"] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [asking, setAsking] = useState<Forget | null>(null);

  async function send(file: File) {
    const problem = fileProblem(file);
    if (problem !== null) {
      setLines([problem]);
      return;
    }
    setBusy(true);
    setLines([SENDING]);
    try {
      const text = await file.text();
      const res = await apiFetch("/api/network/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: file.name, text }),
      });
      const json: unknown = await res.json().catch(() => null);
      const result = res.ok ? NetworkResult.safeParse(json) : null;
      if (result?.success) {
        setLines(resultLines(result.data));
        if (result.data.outcome === "imported") router.refresh();
      } else {
        const error = (json as { error?: unknown } | null)?.error;
        setLines([importErrorWords(res.status, typeof error === "string" ? error : undefined)]);
      }
    } catch (error) {
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function forget(what: Forget) {
    setBusy(true);
    try {
      const res = await apiFetch("/api/network/forget", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(what),
      });
      const json = (await res.json().catch(() => null)) as { forgotten?: unknown } | null;
      const forgotten = res.ok && typeof json?.forgotten === "number" ? json.forgotten : null;
      setLines([forgotWords(forgotten)]);
      if (forgotten !== null) router.refresh();
    } catch (error) {
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED]);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  const confirm = (what: Forget) => (
    <span className="flex flex-wrap items-center gap-2">
      <span>{FORGET_SURE}</span>
      <button type="button" disabled={busy} onClick={() => forget(what)}>
        {YES_FORGET}
      </button>
      <button type="button" disabled={busy} onClick={() => setAsking(null)}>
        {KEEP_LABEL}
      </button>
    </span>
  );

  return (
    <div className="flex flex-col gap-3">
      {lists.length === 0 ? (
        <p className="muted">{NOBODY_YET}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {lists.map((list) => (
            <li key={list.kind} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">{listLine(list)}</span>
              {asking?.scope === "list" && asking.kind === list.kind ? (
                confirm(asking)
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setAsking({ scope: "list", kind: list.kind })}
                >
                  {FORGET_LIST_LABEL}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <label className="flex flex-col gap-1">
        <span>{ADD_LABEL}</span>
        <input
          ref={input}
          type="file"
          accept={NETWORK_ACCEPT}
          disabled={busy}
          className="max-w-full"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) void send(file);
          }}
        />
      </label>
      {lists.length === 0 ? null : asking?.scope === "all" ? (
        confirm(asking)
      ) : (
        <button type="button" disabled={busy} onClick={() => setAsking({ scope: "all" })}>
          {FORGET_ALL_LABEL}
        </button>
      )}
      <div aria-live="polite">
        {lines.map((line) => (
          <p key={line} className="muted">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
