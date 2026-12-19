"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../../src/client-fetch";
import { REACH_FAILED } from "../../../../src/plain-words";
import {
  CHECK_TIMEOUT_MS,
  type CheckSource,
  checkResultWords,
  lastCheckLine,
  MAX_LINKEDIN_FILE_CHARS,
  type ScanView,
} from "../../../../src/profile-grade";

// The five profile checks (NS-554 slice 3), each run only on Paul's press through the API's own
// session endpoints (`/profile/scan/*`), which read, check and store the scan. The page then
// reloads, so the grade shows the new scan. No form here is the page's main button.

type Ask = { path: string; body: () => Promise<Record<string, unknown> | string> };

function CheckForm({
  source,
  title,
  last,
  ask,
  button,
  children,
}: {
  source: CheckSource;
  title: string;
  last: ScanView | undefined | null;
  ask: Ask;
  button: string;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      const body = await ask.body();
      // A string is a problem with what Paul entered, said before anything is sent.
      if (typeof body === "string") {
        setMessage(body);
        return;
      }
      const res = await apiFetch(
        `/api/profile/scan/${ask.path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        fetch,
        CHECK_TIMEOUT_MS,
      );
      setMessage(checkResultWords(res.status, await res.json().catch(() => null)));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="card"
      aria-labelledby={`check-${source}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <h3 id={`check-${source}`}>{title}</h3>
      {/* null: the last checks couldn't be read, so nothing is said about this one. */}
      {last === null ? null : <p className="muted">{lastCheckLine(last)}</p>}
      {children}
      <div className="form-actions">
        <button type="submit" disabled={busy}>
          {busy ? "Checking…" : button}
        </button>
      </div>
      <p role="status">{message}</p>
    </form>
  );
}

// A chosen file's text, or a problem with it in words; nothing when no file was chosen.
async function fileText(
  file: File | undefined,
  what: string,
): Promise<{ text: string } | { problem: string } | null> {
  if (!file) return null;
  const text = await file.text();
  return text.length > MAX_LINKEDIN_FILE_CHARS ? { problem: `${what} is too big.` } : { text };
}

export function CheckForms({ scans }: { scans: ScanView[] | null }) {
  const [username, setUsername] = useState("");
  const [site, setSite] = useState("");
  const [profileFile, setProfileFile] = useState<File | undefined>();
  const [skillsFile, setSkillsFile] = useState<File | undefined>();
  const last = (source: CheckSource) =>
    scans === null ? null : scans.find((s) => s.source === source);

  return (
    <>
      <CheckForm
        source="github"
        title="Your GitHub profile"
        last={last("github")}
        button="Check GitHub"
        ask={{
          path: "github",
          body: async () =>
            username.trim() ? { username: username.trim() } : "Type your GitHub name first.",
        }}
      >
        <label htmlFor="check-github-name">Your GitHub name</label>
        <input
          id="check-github-name"
          className="field"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </CheckForm>
      <CheckForm
        source="site"
        title="Your website"
        last={last("site")}
        button="Check my website"
        ask={{
          path: "site",
          body: async () =>
            site.trim() ? { url: site.trim() } : "Type your website's address first.",
        }}
      >
        <label htmlFor="check-site-url">Your website's address</label>
        <input
          id="check-site-url"
          className="field"
          type="url"
          inputMode="url"
          autoComplete="url"
          placeholder="https://"
          value={site}
          onChange={(e) => setSite(e.target.value)}
        />
      </CheckForm>
      <CheckForm
        source="linkedin"
        title="Your LinkedIn data"
        last={last("linkedin")}
        button="Check my LinkedIn data"
        ask={{
          path: "linkedin",
          body: async () => {
            const profile = await fileText(profileFile, "Profile.csv");
            if (profile === null) return "Choose the Profile.csv file first.";
            if ("problem" in profile) return profile.problem;
            const skills = await fileText(skillsFile, "Skills.csv");
            if (skills && "problem" in skills) return skills.problem;
            return skills
              ? { profile: profile.text, skills: skills.text }
              : { profile: profile.text };
          },
        }}
      >
        <p className="muted">
          Use the files in your LinkedIn data download. Northstar reads them once and keeps only
          what to fix. Or open your LinkedIn page and use the extension's Check my profile.
        </p>
        <label htmlFor="check-linkedin-profile">Profile.csv</label>
        <input
          id="check-linkedin-profile"
          className="field"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setProfileFile(e.target.files?.[0])}
        />
        <label htmlFor="check-linkedin-skills">Skills.csv (if you have it)</label>
        <input
          id="check-linkedin-skills"
          className="field"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setSkillsFile(e.target.files?.[0])}
        />
      </CheckForm>
      <CheckForm
        source="consistency"
        title="Your past jobs"
        last={last("consistency")}
        button="Check my profiles agree"
        ask={{ path: "consistency", body: async () => ({}) }}
      >
        <p className="muted">
          Checks that your profiles name the same companies, titles and dates as your past jobs.
        </p>
      </CheckForm>
      <CheckForm
        source="keywords"
        title="The jobs you want"
        last={last("keywords")}
        button="Check against my jobs"
        ask={{ path: "keywords", body: async () => ({}) }}
      >
        <p className="muted">
          Checks your profiles mention the skills your best job matches ask for.
        </p>
      </CheckForm>
    </>
  );
}
