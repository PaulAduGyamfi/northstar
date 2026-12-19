"use client";
import {
  Award,
  BriefcaseBusiness,
  Check,
  FileText,
  GitCommitHorizontal,
  GitPullRequest,
  PenLine,
  Plus,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { RESUME_ACCEPT } from "../../src/resume";
import {
  previewSampleSkills,
  SAMPLE_KINDS,
  type SampleList,
  type SkillPreview,
  sampleError,
  sampleSkills,
} from "../../src/work-samples";
import styles from "./career-dna.module.css";
import skillStyles from "./work-sample-skills.module.css";

const choices = [
  ["case_study", FileText],
  ["portfolio", BriefcaseBusiness],
  ["certification", Award],
  ["writing", PenLine],
  ["commit", GitCommitHorizontal],
  ["pull", GitPullRequest],
] as const;

function SampleSkills({
  busy,
  certification,
  onEdit,
}: {
  busy: boolean;
  certification: boolean;
  onEdit: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<
    (SkillPreview & { fromNote: boolean; loading: boolean }) | null
  >(null);
  const selected = sampleSkills(value);
  const full = selected.length >= 8;

  async function suggest(source: File | string) {
    const fromNote = typeof source === "string";
    setPreview({ fromNote, loading: true, skills: [], message: "Checking for skills…" });
    const result = await previewSampleSkills(source);
    setPreview({ ...result, fromNote, loading: false });
  }

  return (
    <>
      <label className={styles.sampleWide}>
        {certification ? "What did you demonstrate to earn it?" : "What did you do?"}
        <textarea
          disabled={busy}
          readOnly={preview?.fromNote && preview.loading}
          name="contribution"
          required
          rows={2}
          maxLength={300}
          placeholder="I cut the intake form to one page and trained the front desk team."
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            if (preview?.fromNote) setPreview(null);
          }}
        />
      </label>
      <div className={`${styles.sampleWide} ${skillStyles.preview}`}>
        <strong>Find skills (optional)</strong>
        <small>
          Northstar reads files on this device without saving them. Choose DOCX, TXT, Markdown or a
          searchable PDF (up to 20 pages). File limit is 5 MB.
        </small>
        <input
          hidden
          type="file"
          accept={RESUME_ACCEPT}
          ref={file}
          aria-label="Work sample document"
          disabled={busy || preview?.loading}
          onChange={(event) => {
            event.stopPropagation();
            const selectedFile = event.target.files?.[0];
            event.target.value = "";
            if (selectedFile) void suggest(selectedFile);
          }}
        />
        <div className={styles.skillChips}>
          <button
            type="button"
            className={styles.choice}
            disabled={busy || preview?.loading}
            onClick={() => file.current?.click()}
          >
            <FileText size={16} aria-hidden="true" /> Choose a document
          </button>
          <button
            type="button"
            className={styles.choice}
            disabled={busy || preview?.loading || !note.trim()}
            onClick={() => void suggest(note)}
          >
            <PenLine size={16} aria-hidden="true" /> Use my note
          </button>
        </div>
        <small role="status">
          {preview?.message}
          {preview?.skills.length && full ? " Remove a skill below to add another." : null}
        </small>
        {preview && preview.skills.length > 0 && (
          <div className={styles.skillChips}>
            {preview.skills.map((skill) => {
              const index = selected.findIndex((s) => s.toLowerCase() === skill.toLowerCase());
              const active = index >= 0;
              const Icon = active ? Check : Plus;
              return (
                <button
                  key={skill}
                  type="button"
                  aria-pressed={active}
                  className={active ? styles.skillChip : styles.choice}
                  disabled={busy || (full && !active)}
                  onClick={() => {
                    const next = active
                      ? selected.filter((_, i) => i !== index)
                      : [...selected, skill];
                    setValue(next.join(", "));
                    onEdit();
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {skill}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <label>
        Skills used (optional)
        <input
          disabled={busy}
          name="skills"
          placeholder="Training, process improvement"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <small>Use commas to split up to 8 skills.</small>
      </label>
    </>
  );
}

export function WorkSamples({ items }: { items: SampleList }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<keyof typeof SAMPLE_KINDS>("sample");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef<string | null>(null);
  const milestone = kind === "commit" || kind === "pull";
  async function save(
    change: { action: "add"; sample: object; requestId: string } | { action: "remove"; id: string },
  ) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await apiFetch("/api/growth/work-samples", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      const result = await response.json();
      if (!response.ok || typeof result.changed !== "boolean") {
        setNotice(sampleError(result.error));
        return;
      }
      if (change.action === "add") {
        setAdding(false);
        setKind("sample");
        request.current = null;
      }
      const message =
        change.action === "remove"
          ? "Sample removed."
          : result.changed
            ? "Sample saved."
            : "You already saved this sample.";
      setNotice(result.careerDnaLater ? `${message} Your report could not update yet.` : message);
      router.refresh();
    } catch (error) {
      setNotice(isTimeout(error) ? TIMED_OUT_MESSAGE : sampleError());
    } finally {
      setBusy(false);
    }
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (field: string) => String(data.get(field) ?? "").trim();
    const skills = sampleSkills(value("skills"));
    if (skills.length > 8 || skills.some((s) => s.length > 50)) {
      setNotice("Add up to 8 skills. Use up to 50 characters for each skill.");
      return;
    }
    if (!value("title") || !value("contribution")) {
      setNotice("Add a title and a short note on what you did.");
      return;
    }
    request.current ??= crypto.randomUUID();
    void save({
      action: "add",
      requestId: request.current,
      sample: {
        kind,
        title: value("title"),
        contribution: value("contribution").replace(/\s+/g, " "),
        skills,
        url: value("url") || null,
      },
    });
  }
  return (
    <>
      <div className={styles.growthHeader}>
        <h2 id="work-samples">Work samples</h2>
        {!adding && (
          <button
            type="button"
            className={styles.history}
            onClick={() => {
              setAdding(true);
              setNotice("");
            }}
            disabled={busy}
          >
            Add a sample
          </button>
        )}
      </div>
      {!adding && (
        <fieldset className={styles.samples}>
          <legend className="visually-hidden">Add a sample by type</legend>
          {choices.map(([type, Icon]) => (
            <button
              key={type}
              className={styles.choice}
              type="button"
              disabled={busy}
              onClick={() => {
                setKind(type);
                setNotice("");
                setAdding(true);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {SAMPLE_KINDS[type]}
            </button>
          ))}
        </fieldset>
      )}
      <p>
        Notes stay on this device. Northstar keeps removed samples in your history, leaves links
        unopened and never edits your resume here.
      </p>
      {adding && (
        <form
          className={styles.sampleForm}
          onSubmit={add}
          onChange={() => {
            request.current = null;
          }}
        >
          <label>
            Type of work
            <select
              disabled={busy}
              value={kind}
              onChange={(event) => setKind(event.target.value as keyof typeof SAMPLE_KINDS)}
            >
              {Object.entries(SAMPLE_KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Title
            <input
              disabled={busy}
              name="title"
              required
              maxLength={100}
              placeholder={
                kind === "certification" ? "Credential and issuer" : "Patient intake redesign"
              }
            />
          </label>
          <SampleSkills
            busy={busy}
            certification={kind === "certification"}
            onEdit={() => {
              request.current = null;
            }}
          />
          <label>
            {milestone ? `${SAMPLE_KINDS[kind]} link` : "Source link (optional)"}
            <input
              disabled={busy}
              name="url"
              type="url"
              maxLength={500}
              required={milestone}
              placeholder={
                kind === "pull"
                  ? "https://github.com/org/repo/pull/42"
                  : kind === "commit"
                    ? "https://github.com/org/repo/commit/…"
                    : "https://example.com/work"
              }
            />
            <small>
              {kind === "commit"
                ? "Paste the full link with the 40-character commit ID."
                : kind === "pull"
                  ? "Paste the link to a single pull request."
                  : "For private work, leave the link blank and omit sensitive details."}
            </small>
          </label>
          <div className={styles.sampleWide}>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Saving…" : "Save sample"}
            </button>{" "}
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                request.current = null;
                setNotice("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <p role="status">{notice}</p>
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map(({ id, sample }) => (
            <li key={id}>
              <div className={styles.growthHeader}>
                <div>
                  <strong>
                    {sample.url ? (
                      <a href={sample.url} target="_blank" rel="noreferrer">
                        {sample.title} ↗
                      </a>
                    ) : (
                      sample.title
                    )}
                  </strong>
                  <p>{SAMPLE_KINDS[sample.kind]} · Added by you</p>
                </div>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  aria-label={`Remove ${sample.title}`}
                  onClick={() => void save({ action: "remove", id })}
                >
                  Remove
                </button>
              </div>
              <p>{sample.contribution}</p>
              {sample.skills.length > 0 && <p>{sample.skills.join(" · ")}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
