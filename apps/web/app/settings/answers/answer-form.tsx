"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type AnswerField,
  answersFor,
  answersToSave,
  CHOICES,
  type Draft,
  type FieldInfo,
  incompleteWords,
  type StoredAnswer,
  saveAnswers,
  saveSummary,
  valueWords,
} from "../../../src/answers";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import styles from "../profile-settings.module.css";

type Drafts = Partial<Record<AnswerField, Draft>>;
type Notes = Partial<Record<AnswerField, string>>;

// Each single question starts from its saved answer; a keyed row starts empty.
function initialDrafts(questions: FieldInfo[], stored: StoredAnswer[]): Drafts {
  const drafts: Drafts = {};
  for (const q of questions) {
    const saved = q.keyedBy ? "" : (answersFor(stored, q.field)[0]?.value ?? "");
    drafts[q.field] = { value: saved, qualifier: "" };
  }
  return drafts;
}

// "Answers for application forms" as one form with one Save (NS-314, was one form per question in
// NS-298 slice 4). Save sends only the answers that changed, one request each, through the API's
// session endpoint, which checks each like `profile settings set`. A refused answer keeps what was
// typed and gets its fix by its question.
export function AnswersForm({
  main,
  other,
  stored,
}: {
  main: FieldInfo[];
  other: FieldInfo[];
  stored: StoredAnswer[];
}) {
  const router = useRouter();
  const questions = [...main, ...other];
  const [drafts, setDrafts] = useState<Drafts>(() => initialDrafts(questions, stored));
  const [notes, setNotes] = useState<Notes>({});
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  const setDraft = (field: AnswerField, part: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [field]: { value: "", qualifier: "", ...d[field], ...part } }));

  async function save() {
    setBusy(true);
    setSummary(null);
    const { toSave, incomplete } = answersToSave(questions, drafts, stored);
    const keyedByOf = (field: AnswerField) =>
      questions.find((q) => q.field === field)?.keyedBy?.label;
    const {
      tally,
      notes: refused,
      cleared,
    } = await saveAnswers(
      toSave,
      async (answer) => {
        const res = await apiFetch("/api/settings/answers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(answer),
        });
        const body = (await res.json().catch(() => ({}))) as { saved?: unknown; error?: unknown };
        return { status: res.status, body };
      },
      { keyedByOf, isTimeout, timedOutWords: TIMED_OUT_MESSAGE },
    );
    const next: Notes = { ...refused };
    for (const field of incomplete) next[field] = incompleteWords(keyedByOf(field) ?? "box");
    // A saved keyed row empties for the next one; a saved single answer keeps showing its value.
    setDrafts((d) => {
      const out = { ...d };
      for (const field of cleared) {
        if (questions.find((q) => q.field === field)?.keyedBy)
          out[field] = { value: "", qualifier: "" };
      }
      return out;
    });
    setNotes(next);
    setSummary(saveSummary({ ...tally, incomplete: incomplete.length }));
    setBusy(false);
    if (tally.saved > 0) router.refresh();
  }

  const question = (q: FieldInfo) => (
    <Question
      key={q.field}
      info={q}
      stored={answersFor(stored, q.field)}
      draft={drafts[q.field] ?? { value: "", qualifier: "" }}
      setDraft={(part) => setDraft(q.field, part)}
      note={notes[q.field] ?? null}
      busy={busy}
    />
  );

  return (
    // The API checks each answer and words its fix (web.md); the browser's own checks would stop
    // every answer at once over one box, in its own words.
    <form
      className="answers"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2>Asked by almost every form</h2>
      {main.map(question)}
      <h2>Asked by some forms</h2>
      {other.map(question)}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      <p role="status">{summary}</p>
    </form>
  );
}

// One question: what is saved, and its boxes. For a question asked per country, skill or company,
// the boxes add one (or change one, by typing its name again).
function Question({
  info,
  stored,
  draft,
  setDraft,
  note,
  busy,
}: {
  info: FieldInfo;
  stored: StoredAnswer[];
  draft: Draft;
  setDraft: (part: Partial<Draft>) => void;
  note: string | null;
  busy: boolean;
}) {
  const single = info.keyedBy ? undefined : stored[0];
  const id = (part: string) => `answer-${info.field}-${part}`;
  return (
    // Locked while saving, so a row typed meanwhile isn't cleared by the save that ends.
    <fieldset
      className="answer"
      aria-labelledby={id("question")}
      aria-describedby={note ? id("note") : undefined}
      disabled={busy}
    >
      <h3 id={id("question")}>{info.question}</h3>
      {info.hint ? <p className="muted">{info.hint}</p> : null}
      {info.keyedBy ? (
        stored.length === 0 ? (
          <p className="muted">None saved yet.</p>
        ) : (
          <ul className="answer-list" aria-describedby={id("hint")}>
            {stored.map((a) => (
              <li key={a.qualifier}>
                {a.qualifier}: {valueWords(info.input, a.value)}
              </li>
            ))}
          </ul>
        )
      ) : (
        <p className="muted">
          {single ? `Saved: ${valueWords(info.input, single.value)}` : "Not answered yet."}
        </p>
      )}
      {info.keyedBy && stored.length > 0 ? (
        <p className="muted" id={id("hint")}>
          To change one, type its {info.keyedBy.label.toLowerCase()} again with the new answer.
        </p>
      ) : null}
      {info.keyedBy ? (
        <>
          <label htmlFor={id("qualifier")}>{info.keyedBy.label}</label>
          <input
            id={id("qualifier")}
            className="field"
            placeholder={info.keyedBy.placeholder}
            value={draft.qualifier}
            onChange={(e) => setDraft({ qualifier: e.target.value })}
          />
        </>
      ) : null}
      <ValueInput
        info={info}
        value={draft.value}
        setValue={(value) => setDraft({ value })}
        labelledBy={id("question")}
      />
      {note ? (
        <p className="answer-note" id={id("note")}>
          {note}
        </p>
      ) : null}
    </fieldset>
  );
}

// The answer's own box: a choice for yes-or-no and ways of working, else a box of the right kind.
function ValueInput({
  info,
  value,
  setValue,
  labelledBy,
}: {
  info: FieldInfo;
  value: string;
  setValue: (v: string) => void;
  labelledBy: string;
}) {
  if (info.input === "yes_no" || info.input === "arrangement")
    return (
      // The question's fieldset already names this group, so it isn't labelled twice.
      <div role="radiogroup" className={styles.inlineChoices}>
        {CHOICES[info.input].map((c) => (
          <label key={c.value}>
            <input
              type="radio"
              name={`answer-${info.field}`}
              value={c.value}
              checked={value === c.value}
              onChange={() => setValue(c.value)}
            />{" "}
            {c.label}
          </label>
        ))}
      </div>
    );
  const boxId = `answer-${info.field}-value`;
  const type = info.input === "date" ? "date" : info.input === "link" ? "url" : "text";
  return (
    <>
      {info.valueLabel ? <label htmlFor={boxId}>{info.valueLabel}</label> : null}
      <input
        id={boxId}
        aria-labelledby={info.valueLabel ? undefined : labelledBy}
        className="field"
        type={type}
        // A number keypad for years, but a text box, so the API's own fix shows for a bad value.
        inputMode={info.input === "years" ? "numeric" : undefined}
        placeholder={info.input === "link" ? "https://" : undefined}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </>
  );
}
