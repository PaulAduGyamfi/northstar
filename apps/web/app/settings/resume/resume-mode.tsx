"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../../src/client-fetch";

const path = "/api/profile/resume/mode";

async function preference(value?: boolean) {
  const response = await apiFetch(
    path,
    value === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ originalOnly: value }),
        },
  );
  if (!response.ok) throw new Error("Unavailable");
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("originalOnly" in body) ||
    typeof body.originalOnly !== "boolean" ||
    (value !== undefined && body.originalOnly !== value)
  )
    throw new Error("Unconfirmed");
  return body.originalOnly;
}

export function ResumeMode() {
  const [original, setOriginal] = useState<boolean | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "saving" | "saved" | "error">("loading");
  useEffect(() => {
    if (state !== "loading") return;
    let active = true;
    void preference()
      .then((value) => {
        if (active) {
          setOriginal(value);
          setState("ready");
        }
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [state]);
  async function save(value: boolean) {
    setOriginal(value);
    setState("saving");
    try {
      setOriginal(await preference(value));
      setState("saved");
    } catch {
      setOriginal(null);
      setState("error");
    }
  }
  return (
    <section aria-labelledby="resume-mode-title" className="resume-mode">
      <h2 id="resume-mode-title">Resume for applications</h2>
      {original !== null && (
        <label className="resume-mode-option">
          <input
            type="checkbox"
            role="switch"
            aria-checked={original}
            checked={original}
            disabled={state === "saving"}
            aria-describedby="resume-mode-info"
            onChange={(e) => void save(e.currentTarget.checked)}
          />
          Use my file without tailoring
        </label>
      )}
      <p className="muted" id="resume-mode-info">
        {state === "saving"
          ? null
          : original === true
            ? "Northstar will attach your PDF or Word file exactly as uploaded. If you use text or Markdown, add a PDF or Word file before applying. For a job waiting with an edited resume, turn it down and prepare it again."
            : original === false
              ? "Northstar can adapt the wording for each job. For PDF and Word files, it keeps your file as is if it can’t verify the layout. Text and Markdown become a PDF."
              : null}
      </p>
      <div role="status">
        {state === "loading"
          ? "Checking your preference…"
          : state === "saving"
            ? "Saving your preference…"
            : state === "error"
              ? "Could not confirm your preference."
              : state === "saved"
                ? original
                  ? "Saved. Tailoring is off."
                  : "Saved. Tailoring is on."
                : ""}
      </div>
      {state === "error" && (
        <button type="button" onClick={() => setState("loading")}>
          Reload preference
        </button>
      )}
    </section>
  );
}
