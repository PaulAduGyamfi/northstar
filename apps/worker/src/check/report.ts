// `pnpm beta:check`'s words (NS-295): plain code that turns what the check found into one line per
// item, a mark and a sentence a nontechnical person can act on, with the one command that fixes
// each problem. It never sees a setting's value, a key, an address or Paul's data: only names,
// yes/no answers and counts (see facts.ts).

export type SettingsFacts = {
  // Whether `.env.app` and `.env` exist at the repo root.
  appFile: boolean;
  ownerFile: boolean;
  // App settings that are unset, or still the example's `change-me`.
  appMissing: string[];
  // Whether the sign-in key line is 64 lowercase hex (the SHA-256 the API needs).
  signinKeyShape: boolean;
  // The database owner's settings found in the apps' environment (they must not be there).
  ownerInApps: string[];
  // The owner's settings `.env` doesn't name.
  ownerMissing: string[];
};

export type Reachable = "ok" | "unreachable" | "refused";

export type ProfileFacts = {
  resume: boolean;
  contact: boolean;
  settings: number;
  preferences: boolean;
  watches: number;
};

export type CheckFacts = {
  settings: SettingsFacts;
  // A worker setting with a bad value, by name, or null.
  badWorkerSetting: string | null;
  database: Reachable | "skipped";
  // How many migrations are applied (null: unknown) and committed; null when not read.
  migrations: { applied: number | null; expected: number } | null;
  temporal: Reachable | "skipped";
  // Null when the database couldn't be read.
  profile: ProfileFacts | null;
  flags: { boardPoll: boolean; jobPipeline: boolean; applyBrowser: boolean; answerDrafts: boolean };
  switches: { subsystem: string; on: boolean }[];
};

// "needed": Northstar can't start until it is fixed. "todo": it starts, but this is still to set up.
export type CheckItem =
  | { kind: "ok"; text: string }
  | { kind: "needed" | "todo"; text: string; fix: string }
  | { kind: "info"; text: string };

const RUNBOOK = "docs/runbooks/beta.md";
const START = "Run: pnpm start (it starts it for you).";

// Settings the apps can't start without; the rest are "to do".
const NEEDED_APP_SETTINGS = ["DATABASE_URL"];

// The switches, in the words the Health page uses, `auto_apply` first.
const SWITCH_WORDS: Record<string, string> = {
  auto_apply: "Sending applications",
  outreach_send: "Sending emails",
  inbox_auto_label: "Labelling your inbox",
  push: "Phone and browser notifications",
  vault: "Saved passwords",
  gmail_drafts: "Writing Gmail drafts",
  calendar_writes: "Adding prep time to your calendar",
};

export function checkItems(f: CheckFacts): CheckItem[] {
  return [
    ...settingsItems(f.settings),
    ...(f.badWorkerSetting === null
      ? []
      : [
          {
            kind: "needed" as const,
            text: `The setting ${f.badWorkerSetting} in .env.app has a value Northstar can't use.`,
            fix: `Look up ${f.badWorkerSetting} in .env.example and set it the way it shows.`,
          },
        ]),
    ...databaseItems(f),
    temporalItem(f.temporal),
    ...profileItems(f.profile),
    ...flagItems(f.flags),
    ...switchItems(f.switches),
  ];
}

function settingsItems(s: SettingsFacts): CheckItem[] {
  if (!s.appFile) {
    return [
      {
        kind: "needed",
        text: "Northstar's settings file (.env.app) isn't there yet.",
        fix: `Follow "First time" in ${RUNBOOK}.`,
      },
    ];
  }
  const items: CheckItem[] = [];
  for (const name of s.ownerInApps) {
    items.push({
      kind: "needed",
      text: `.env.app holds the database owner's setting ${name}, which must stay only in .env.`,
      fix: `Move the ${name} line from .env.app to .env.`,
    });
  }
  if (!s.signinKeyShape) {
    items.push({
      kind: "needed",
      text: "Northstar needs your sign-in key.",
      fix: "Run: pnpm keys, and follow the two steps it shows.",
    });
  }
  for (const name of s.appMissing) {
    const needed = NEEDED_APP_SETTINGS.includes(name);
    items.push({
      kind: needed ? "needed" : "todo",
      text: settingWords(name),
      fix: `Set ${name} in .env.app (see "First time" in ${RUNBOOK}).`,
    });
  }
  if (!s.ownerFile) {
    items.push({
      kind: "needed",
      text: "The database's own settings file (.env) isn't there yet.",
      fix: `Follow "First time" in ${RUNBOOK}.`,
    });
  } else {
    for (const name of s.ownerMissing) {
      items.push({
        kind: "needed",
        text: `The database's settings file (.env) doesn't set ${name}.`,
        fix: `Set ${name} in .env (see "First time" in ${RUNBOOK}).`,
      });
    }
  }
  if (items.length === 0) items.push({ kind: "ok", text: "Your settings files are filled in." });
  return items;
}

// What each missing app setting means, in plain words.
function settingWords(name: string): string {
  switch (name) {
    case "DATABASE_URL":
      return "Northstar doesn't have its database password yet.";
    case "ANTHROPIC_API_KEY":
      return "Northstar has no Claude key yet, so it can't read your resume or sort your email.";
    case "GOOGLE_OAUTH_CLIENT_ID":
    case "GOOGLE_OAUTH_CLIENT_SECRET":
      return "Northstar isn't set up to sign in to Google yet, so it can't read your job email.";
    default:
      return `The setting ${name} isn't filled in yet.`;
  }
}

function databaseItems(f: CheckFacts): CheckItem[] {
  switch (f.database) {
    case "skipped":
      return [];
    case "unreachable":
      return [{ kind: "needed", text: "Northstar's database isn't answering.", fix: START }];
    case "refused":
      return [
        {
          kind: "needed",
          text: "The database didn't accept Northstar's password.",
          fix: `Check DATABASE_URL in .env.app, and the database password step in "First time" in ${RUNBOOK}.`,
        },
      ];
    case "ok": {
      const m = f.migrations;
      if (m !== null && (m.applied === null || m.applied < m.expected)) {
        return [
          { kind: "ok", text: "Northstar's database is answering." },
          {
            kind: "needed",
            text: "Northstar's database has updates waiting.",
            fix: "Run: pnpm start (it applies them for you).",
          },
        ];
      }
      return [{ kind: "ok", text: "Northstar's database is answering and up to date." }];
    }
  }
}

function temporalItem(t: CheckFacts["temporal"]): CheckItem {
  if (t === "ok")
    return { kind: "ok", text: "The part that runs Northstar's background work is answering." };
  if (t === "skipped") {
    return { kind: "info", text: "Background work wasn't checked: fix the problems above first." };
  }
  return {
    kind: "needed",
    text: "The part that runs Northstar's background work isn't answering.",
    fix: START,
  };
}

function profileItems(p: ProfileFacts | null): CheckItem[] {
  if (p === null) {
    return [
      {
        kind: "info",
        text: "Your profile wasn't checked: Northstar's database must answer first.",
      },
    ];
  }
  const items: CheckItem[] = [];
  const todo = (done: boolean, okText: string, text: string, fix: string) =>
    items.push(done ? { kind: "ok", text: okText } : { kind: "todo", text, fix });
  todo(
    p.resume,
    "Your resume is in.",
    "Add your resume, so Northstar knows your experience.",
    "Run: pnpm --filter @northstar/profile profile import-resume data/<your resume file>",
  );
  todo(
    p.contact,
    "Your contact details are in.",
    "Add your contact details for application forms.",
    'Run: pnpm --filter @northstar/profile profile contact set --first "<first name>" --last "<last name>" --email <email> --phone "<phone>"',
  );
  todo(
    p.settings > 0,
    `You've answered ${p.settings} common application question${p.settings === 1 ? "" : "s"}.`,
    "Answer the common application questions, such as whether you can work in a country.",
    "Run: pnpm --filter @northstar/profile profile settings set work_authorization yes --for <country>",
  );
  todo(
    p.preferences,
    "Your job preferences are set.",
    "Tell Northstar which jobs you want.",
    'Run: pnpm --filter @northstar/sources jobs prefs set titles "<job title>, <another title>"',
  );
  todo(
    p.watches > 0,
    `You're watching ${p.watches} job board${p.watches === 1 ? "" : "s"}.`,
    "Pick at least one job board to watch for new jobs.",
    "Run: pnpm --filter @northstar/sources jobs watch add <the board's link> --tier 1",
  );
  return items;
}

function flagItems(flags: CheckFacts["flags"]): CheckItem[] {
  const line = (on: boolean, what: string, name: string): CheckItem => ({
    kind: "info",
    text: on
      ? `${what}: on (${name}=on in .env.app).`
      : `${what}: off. To turn it on, set ${name}=on in .env.app.`,
  });
  return [
    line(flags.boardPoll, "Checking your job boards for new jobs", "WORKER_BOARD_POLL"),
    line(flags.jobPipeline, "Preparing applications for your approval", "WORKER_JOB_PIPELINE"),
    line(
      flags.applyBrowser,
      "Filling in and sending approved applications",
      "WORKER_APPLY_BROWSER",
    ),
    line(
      flags.answerDrafts,
      "Drafting answers to new application questions",
      "WORKER_ANSWER_DRAFTS",
    ),
  ];
}

function switchItems(switches: CheckFacts["switches"]): CheckItem[] {
  // `auto_apply` first, then the rest in the order given.
  const ordered = [
    ...switches.filter((s) => s.subsystem === "auto_apply"),
    ...switches.filter((s) => s.subsystem !== "auto_apply"),
  ];
  return [
    { kind: "info", text: "Safety switches (turn them on or off on the Health page):" },
    ...ordered.map(
      (s): CheckItem => ({
        kind: "info",
        text: `  ${switchWords(s.subsystem)}: ${s.on ? "on" : "off"}`,
      }),
    ),
  ];
}

// A switch in words; a source or model switch by what it does, anything else by its name.
function switchWords(subsystem: string): string {
  const known = SWITCH_WORDS[subsystem];
  if (known !== undefined) return known;
  if (subsystem.startsWith("source:")) return `Reading ${subsystem.slice(7)} job boards`;
  if (subsystem.startsWith("agent:")) return `Claude's ${subsystem.slice(6)} step`;
  return subsystem;
}

// The printed report and whether the command fails: only a "needed" problem fails it.
export function renderReport(items: CheckItem[]): { text: string; failed: boolean } {
  const lines = items.map((item) => {
    if (item.kind === "ok") return `  ✓ ${item.text}`;
    if (item.kind === "info") return `  ${item.text}`;
    const mark = item.kind === "needed" ? "✗" : "○";
    return `  ${mark} ${item.text}\n      ${item.fix}`;
  });
  const needed = items.filter((i) => i.kind === "needed").length;
  const todo = items.filter((i) => i.kind === "todo").length;
  const summary =
    needed > 0
      ? `Northstar can't start yet: fix the ${needed === 1 ? "problem" : `${needed} problems`} marked ✗ above.`
      : todo > 0
        ? `Northstar is ready to start. ${todo === 1 ? "One thing" : `${todo} things`} marked ○ still need setting up.`
        : "Northstar is ready to start, and everything is set up.";
  return {
    text: ["Checking Northstar's setup…", "", ...lines, "", summary].join("\n"),
    failed: needed > 0,
  };
}
