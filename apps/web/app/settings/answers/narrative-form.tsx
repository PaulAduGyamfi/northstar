"use client";

import { useState } from "react";
import { apiFetch } from "../../../src/client-fetch";
import { importedAnswers, type ProfileAnswer } from "../../../src/profile-answers";
import styles from "../profile-settings.module.css";

export function NarrativeForm({ items }: { items: ProfileAnswer[] }) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((item) => [item.canonicalId, item.text ?? ""])),
  );
  const [savedTexts, setSavedTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((item) => [item.canonicalId, item.text ?? ""])),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function importDrafts(file: File) {
    try {
      if (file.size > 128_000) throw new Error("large");
      const raw: unknown = JSON.parse(await file.text());
      const imported = importedAnswers(raw, items);
      if (imported === null) throw new Error("empty");
      setDrafts((current) => ({ ...current, ...imported }));
      setMessage(
        `Loaded ${Object.keys(imported).length} draft answers. Review them before saving.`,
      );
    } catch {
      setMessage("That file has no usable answers. Choose a JSON file keyed by question ID.");
    }
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    let saved = 0;
    let failed = 0;
    for (const item of items) {
      const text = drafts[item.canonicalId]?.trim() ?? "";
      if (!text || text === savedTexts[item.canonicalId]) continue;
      try {
        const result = await apiFetch("/api/profile/answers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ canonicalId: item.canonicalId, text }),
        });
        if (result.ok) {
          const body = (await result.json().catch(() => ({}))) as { saved?: unknown };
          if (typeof body.saved !== "boolean") {
            failed++;
            continue;
          }
          if (body.saved) saved++;
          setSavedTexts((current) => ({ ...current, [item.canonicalId]: text }));
        } else failed++;
      } catch {
        failed++;
      }
    }
    setMessage(
      `${saved} answers saved. Northstar will check waiting jobs again.${failed ? ` ${failed} could not be saved. Check them and try again.` : ""}`,
    );
    setBusy(false);
  }

  return (
    <section className={`card ${styles.panel}`} aria-labelledby="short-answers-heading">
      <h2 id="short-answers-heading">Short answers to prepare</h2>
      <p className="muted">
        Write answers once for common application questions. Northstar reuses your words when a form
        asks the same question. Your sending rules still apply.
      </p>
      <p>
        <label htmlFor="answer-import">Import draft answers (JSON)</label>{" "}
        <input
          id="answer-import"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importDrafts(file);
          }}
        />
      </p>
      <div className="answers">
        {items.map((item) => (
          <div className="answer" key={item.canonicalId}>
            <label htmlFor={`narrative-${item.canonicalId}`}>{item.question}</label>
            <textarea
              className="field"
              id={`narrative-${item.canonicalId}`}
              rows={4}
              maxLength={5000}
              value={drafts[item.canonicalId] ?? ""}
              onChange={(event) =>
                setDrafts((current) => ({ ...current, [item.canonicalId]: event.target.value }))
              }
            />
          </div>
        ))}
      </div>
      <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
        {busy ? "Saving…" : "Save short answers"}
      </button>
      <p role="status">{message}</p>
    </section>
  );
}
