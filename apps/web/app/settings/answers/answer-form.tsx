"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type AnswerField,
  answerSaveWords,
  CHOICES,
  type FieldInfo,
  type StoredAnswer,
  valueWords,
} from "../../../src/answers";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";

// One question on "Answers for application forms" (NS-298 slice 4): what is saved, and a form to
// change it (or, for a question asked per country, skill or company, to add one). It saves only
// through the API's session endpoint, which checks the answer like `profile settings set`.
export function AnswerForm({ info, stored }: { info: FieldInfo; stored: StoredAnswer[] }) {
  const router = useRouter();
  const single = info.keyedBy ? undefined : stored[0];
  const [qualifier, setQualifier] = useState("");
  const [value, setValue] = useState(single?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const id = (part: string) => `answer-${info.field}-${part}`;

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: info.field satisfies AnswerField, value, qualifier }),
      });
      const body = (await res.json().catch(() => ({}))) as { saved?: unknown; error?: unknown };
      setMessage(answerSaveWords(res.status, body, info.keyedBy?.label));
      if (res.ok) {
        if (info.keyedBy) {
          setQualifier("");
          setValue("");
        }
        router.refresh();
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar. Not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="answer"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 id={id("question")}>{info.question}</h3>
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
            value={qualifier}
            onChange={(e) => setQualifier(e.target.value)}
          />
        </>
      ) : null}
      <ValueInput info={info} value={value} setValue={setValue} labelledBy={id("question")} />
      <button
        type="submit"
        className="secondary"
        disabled={
          busy || value.trim() === "" || (info.keyedBy !== undefined && qualifier.trim() === "")
        }
      >
        Save
      </button>
      <p role="status">{message}</p>
    </form>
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
      <fieldset aria-labelledby={labelledBy}>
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
      </fieldset>
    );
  const boxId = `answer-${info.field}-value`;
  const type =
    info.input === "date"
      ? "date"
      : info.input === "link"
        ? "url"
        : info.input === "years"
          ? "number"
          : "text";
  return (
    <>
      {info.valueLabel ? <label htmlFor={boxId}>{info.valueLabel}</label> : null}
      <input
        id={boxId}
        aria-labelledby={info.valueLabel ? undefined : labelledBy}
        className="field"
        type={type}
        min={info.input === "years" ? 0 : undefined}
        max={info.input === "years" ? 60 : undefined}
        placeholder={info.input === "link" ? "https://" : undefined}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </>
  );
}
