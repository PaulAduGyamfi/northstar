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
  linkedinBody,
  MAX_LINKEDIN_FILE_BYTES,
  type ScanView,
} from "../../../../src/profile-grade";

// The five profile checks (NS-554 slice 3), each run only on Paul's press through the API's own
// session endpoints (`/profile/scan/*`), which read, check and store the scan. The page then
// reloads, so the grade shows the new scan. No form here is the page's main button.

// What a form sends, or a problem with what Paul entered, said before anything is sent.
type Ask = {
  path: string;
  body: () => Promise<{ body: Record<string, unknown> } | { problem: string }>;
  // Run after a check Northstar answered, to clear what was sent.
  done?: () => void;
};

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
      const asked = await ask.body();
      if ("problem" in asked) {
        setMessage(asked.problem);
        return;
      }
      const res = await apiFetch(
        `/api/profile/scan/${ask.path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(asked.body),
        },
        fetch,
        CHECK_TIMEOUT_MS,
      );
      setMessage(checkResultWords(res.status, await res.json().catch(() => null)));
      if (res.ok) {
        ask.done?.();
        router.refresh();
      }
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

// A chosen file's text: null when none was chosen, a problem when it is surely too big or can't
// be read (moved or deleted after it was chosen), never blamed on the connection.
async function fileText(
  file: File | undefined,
  what: string,
): Promise<{ text: string | null } | { problem: string }> {
  if (!file) return { text: null };
  if (file.size > MAX_LINKEDIN_FILE_BYTES) return { problem: `${what} is too big.` };
  try {
    return { text: await file.text() };
  } catch {
    return { problem: `Northstar couldn't open ${what}. Choose it again.` };
  }
}

export function CheckForms({ scans }: { scans: ScanView[] | null }) {
  const [username, setUsername] = useState("");
  const [site, setSite] = useState("");
  const [profileFile, setProfileFile] = useState<File | undefined>();
  const [skillsFile, setSkillsFile] = useState<File | undefined>();
  // Bumped after a LinkedIn check, so the file pickers start empty and the page holds no file.
  const [picked, setPicked] = useState(0);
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
            username.trim()
              ? { body: { username: username.trim() } }
              : { problem: "Type your GitHub name first." },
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
            site.trim()
              ? { body: { url: site.trim() } }
              : { problem: "Type your website's address first." },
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
            if ("problem" in profile) return profile;
            const skills = await fileText(skillsFile, "Skills.csv");
            if ("problem" in skills) return skills;
            return linkedinBody(profile.text, skills.text);
          },
          done: () => {
            setProfileFile(undefined);
            setSkillsFile(undefined);
            setPicked((n) => n + 1);
          },
        }}
      >
        <p className="muted">
          Use the files in your LinkedIn data download. Northstar reads them once and keeps only
          what to fix. Or open your LinkedIn page and use the extension's Check my profile.
        </p>
        <label htmlFor="check-linkedin-profile">Profile.csv</label>
        <input
          key={`profile-${picked}`}
          id="check-linkedin-profile"
          className="field"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setProfileFile(e.target.files?.[0])}
        />
        <label htmlFor="check-linkedin-skills">Skills.csv (if you have it)</label>
        <input
          key={`skills-${picked}`}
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
        ask={{ path: "consistency", body: async () => ({ body: {} }) }}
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
        ask={{ path: "keywords", body: async () => ({ body: {} }) }}
      >
        <p className="muted">
          Checks your profiles mention the skills your best job matches ask for.
        </p>
      </CheckForm>
    </>
  );
}
