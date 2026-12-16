"use client";

import Link from "next/link";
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
  OTHER_QUESTIONS,
  type StoredAnswer,
  saveAnswers,
  saveSummary,
  valueWords,
} from "../../../src/answers";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  countries,
  type Eligibility,
  eligibility,
  initialCountry,
  WORK_FIELDS,
} from "../../../src/eligibility";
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
  onboarding = false,
  onSaved,
}: {
  onboarding?: boolean;
  onSaved?: () => void;
  main: FieldInfo[];
  other: FieldInfo[];
  stored: StoredAnswer[];
}) {
  const router = useRouter();
  const questions = onboarding
    ? OTHER_QUESTIONS.filter((q) =>
        [
          "willing_to_relocate",
          "work_arrangement",
          "earliest_start_date",
          "salary_expectation",
          "linkedin_url",
          "portfolio_url",
        ].includes(q.field),
      )
    : other;
  const [country, setCountry] = useState(() => initialCountry(stored));
  const [chosen, setChosen] = useState<Eligibility>({});
  const saved = eligibility(stored, country);
  const changes = WORK_FIELDS.filter((field) => chosen[field] && chosen[field] !== saved[field]);
  const current = { ...saved, ...chosen };
  const [workError, setWorkError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const legacy = answersFor(stored, "needs_sponsorship")[0];
  const [drafts, setDrafts] = useState<Drafts>(() => initialDrafts(questions, stored));
  const [notes, setNotes] = useState<Notes>({});
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  const setDraft = (field: AnswerField, part: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [field]: { value: "", qualifier: "", ...d[field], ...part } }));

  async function save() {
    setBusy(true);
    setSummary(null);
    setSaveNotice("");
    setWorkError("");
    let eligibilitySaved = false;
    const complete = WORK_FIELDS.every((field) => current[field]);
    if (onboarding && !complete) {
      setWorkError("Choose a country and answer all three questions, or skip this step for now.");
      setBusy(false);
      return;
    }
    if (changes.length) {
      try {
        const result = await apiFetch("/api/settings/eligibility", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            country: country.trim(),
            answers: Object.fromEntries(changes.map((field) => [field, current[field]])),
          }),
        });
        const data = await result.json().catch(() => null);
        if (!result.ok || typeof data?.saved !== "boolean") {
          setWorkError(
            data?.error === "invalid_country"
              ? "Use the full country name in English, like United States or Canada."
              : result.status === 400
                ? "Check the country and your choices, then try again."
                : "We couldn’t confirm the save. Your edits are still here.",
          );
          setBusy(false);
          return;
        }
        eligibilitySaved = true;
        setSaveNotice(
          "Work and visa answers saved. " +
            (data.started === 1
              ? "Northstar started a check for one waiting job."
              : Number.isInteger(data.started) && data.started > 1
                ? `Northstar started checks for ${data.started} waiting jobs.`
                : "Northstar will check waiting jobs again."),
        );
      } catch (error) {
        setWorkError(
          isTimeout(error)
            ? TIMED_OUT_MESSAGE
            : "Couldn’t reach Northstar. Your edits are still here.",
        );
        setBusy(false);
        return;
      }
    }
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
    const hasErrors = tally.unreachable || tally.refused > 0 || incomplete.length > 0;
    setSummary(
      eligibilitySaved && !toSave.length && !hasErrors
        ? null
        : saveSummary({ ...tally, incomplete: incomplete.length }),
    );
    setBusy(false);
    if (tally.saved > 0 || eligibilitySaved) router.refresh();
    if (complete && !hasErrors) onSaved?.();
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
      {!onboarding && <h2>Where you can work</h2>}
      <fieldset
        className="answer"
        aria-labelledby="answer-needs_sponsorship-question"
        disabled={busy}
      >
        <h3 id="answer-needs_sponsorship-question">
          <label htmlFor="work-country">Country of work</label>
        </h3>
        <input
          id="work-country"
          autoComplete="off"
          className="field"
          maxLength={100}
          placeholder="United States"
          list="saved-countries"
          readOnly={changes.length > 0}
          aria-describedby="country-help"
          value={country}
          onChange={(e) => {
            setChosen({});
            setCountry(e.target.value);
            setWorkError("");
            setSaveNotice("");
          }}
        />
        <p className="muted" id="country-help">
          Use the full country name in English. Save one country at a time.
        </p>
        {changes.length > 0 && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setChosen({});
              setCountry("");
              setWorkError("");
              setSaveNotice("");
            }}
          >
            Discard these choices and change country
          </button>
        )}
        <datalist id="saved-countries">
          {countries(stored).map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {legacy && (
          <p className="muted">
            Earlier visa answer for all countries — {valueWords("yes_no", legacy.value)}. Save the
            two visa answers below for this country.
          </p>
        )}
        {workError && (
          <p className="answer-note" role="alert">
            {workError}
          </p>
        )}
      </fieldset>
      {WORK_FIELDS.map((field) => {
        const info = main.find((q) => q.field === field);
        if (!info) return null;
        const id = `answer-${field}-question`;
        return (
          <fieldset
            className="answer"
            key={field}
            aria-labelledby={id}
            disabled={busy || !country.trim()}
          >
            <h3 id={id}>{info.question}</h3>
            {!onboarding && answersFor(stored, field).length > 0 && (
              <ul className="answer-list">
                {answersFor(stored, field).map((row) => (
                  <li key={row.qualifier}>
                    {row.qualifier}: {valueWords("yes_no", row.value)}
                  </li>
                ))}
              </ul>
            )}
            <ValueInput
              info={info}
              labelledBy={id}
              value={current[field] ?? ""}
              setValue={(value) => {
                if (value !== "yes" && value !== "no") return;
                setWorkError("");
                setSaveNotice("");
                setChosen({ ...chosen, [field]: value });
              }}
            />
          </fieldset>
        );
      })}
      <p role="status">{saveNotice}</p>
      {onboarding ? (
        <details>
          <summary>More details to save time (optional)</summary>
          {questions.map(question)}
        </details>
      ) : (
        <>
          <h2>Asked by some forms</h2>
          {questions.map(question)}
        </>
      )}
      <p className="muted">
        Saved answers can restart waiting jobs and fill future forms. Your{" "}
        <Link href="/settings/send-for-me">sending rules</Link> still apply.
      </p>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : onboarding ? "Save and continue" : "Save"}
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
      <div role="radiogroup" aria-labelledby={labelledBy} className={styles.inlineChoices}>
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
