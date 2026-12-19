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

// "not_set_up": the database answers but Northstar's tables or login aren't made yet (its updates
// have never been applied).
export type Reachable = "ok" | "unreachable" | "refused" | "not_set_up";

export type ProfileFacts = {
  resume: boolean;
  contact: boolean;
  settings: number;
  // Work authorization and both periods of sponsorship for one country (NS-378).
  requiredAnswers: boolean;
  // At least one browser gets notifications (NS-378); null when its table isn't there yet.
  pushSubscribed: boolean | null;
  preferences: boolean;
  watches: number;
  // Paul's stored Google sign-in for reading Gmail and Calendar (NS-320); "unknown" when the
  // database has no grant table yet (updates waiting).
  google: "connected" | "not_connected" | "broken" | "unknown";
};

export type CheckFacts = {
  settings: SettingsFacts;
  // A worker setting with a bad value: its name, "" when the error didn't name one, or null.
  badWorkerSetting: string | null;
  // The ALERT_* setting whose value can't be used (NS-351): the worker still starts and checks
  // job lists, but sends no fresh-job alerts. Its name only, never the value.
  alertProblem: string | null;
  database: Reachable | "skipped";
  // How many migrations are applied (null: unknown) and committed; null when not read.
  migrations: { applied: number | null; expected: number } | null;
  temporal: Reachable | "skipped";
  // Null when the database couldn't be read.
  profile: ProfileFacts | null;
  flags: {
    boardPoll: boolean;
    // Whether Paul set the board poll in the app (NS-351), which wins over the settings file.
    boardPollInApp: boolean;
    boardPollInFile: boolean;
    jobPipeline: boolean;
    // Whether Paul set the job pipeline in the app (NS-319), which wins over the settings file.
    jobPipelineInApp: boolean;
    jobPipelineInFile: boolean;
    applyBrowser: boolean;
    applyBrowserInApp: boolean;
    applyBrowserInFile: boolean;
    chromiumNamed: boolean;
    // The named file exists and may be run (NS-378); null when no path is named.
    chromiumRuns: boolean | null;
    // The PUSH_VAPID_* key pair is set (NS-378; names only, never a value).
    pushSetUp: boolean;
    // WORKER_CHROMIUM_PATH names Playwright's headless shell (NS-344; never the path itself).
    chromiumHeadlessShell: boolean;
    answerDrafts: boolean;
    answerDraftsInApp: boolean;
    answerDraftsInFile: boolean;
    claudeKeyNamed: boolean;
    // Whether the reads client and the vault key's file are set, so the worker reads Gmail and
    // Calendar on its own once Paul connects (NS-320; names only, never a value).
    googleReadsSetUp: boolean;
    // Northstar finds new companies by itself (NS-430): discovery on and not paused.
    findingCompanies: boolean;
  };
  switches: { subsystem: string; on: boolean }[];
};

// "needed": Northstar can't start until it is fixed. "todo": it starts, but this is still to set up.
export type CheckItem =
  | { kind: "ok"; text: string }
  | { kind: "needed" | "todo"; text: string; fix: string }
  | { kind: "info"; text: string };

// Where first-time setup is written down (slice 3 moves it to the runbook), and the one command
// that starts the database and services and applies its updates (`pnpm start`, slice 2).
const GUIDE = 'the "Getting started" section of README.md';
const START =
  "Make sure Docker Desktop is open, then run: pnpm start (it starts them and checks again).";
const MIGRATE = "Run: pnpm start (it applies them).";

// Settings the apps can't start without; the rest are "to do".
const NEEDED_APP_SETTINGS = ["DATABASE_URL"];

// What each switch does, in words; the report shows the switch's own name beside it, as the Health
// page lists it.
const SWITCH_WORDS: Record<string, string> = {
  auto_apply: "Sending applications",
  // NS-538: holds approved outreach notes back from Gmail drafts; nothing is ever sent.
  outreach_send: "Putting outreach notes in Gmail drafts",
  // Shown only while still paused from before (NS-313): Northstar has none of these features.
  inbox_auto_label: "Labelling your inbox",
  gmail_labels: "Gmail labels",
  // NS-322: nothing creates an account on a job site yet.
  account_create: "Creating accounts on job sites",
  push: "Phone and browser notifications",
  vault: "Saved passwords",
  gmail_drafts: "Writing Gmail drafts",
  calendar_writes: "Adding prep time to your calendar",
  google_writes: "Putting approved drafts and prep time in Gmail and Calendar",
};

export function checkItems(f: CheckFacts): CheckItem[] {
  return [
    ...settingsItems(f.settings),
    ...badSettingItems(f.badWorkerSetting),
    ...alertItems(f.alertProblem),
    ...databaseItems(f),
    temporalItem(f.temporal),
    ...profileItems(f.profile, f.flags.findingCompanies),
    ...googleItems(f.profile, f.flags.googleReadsSetUp, f.flags.claudeKeyNamed),
    // The switches are Paul's settings in the app, and they and the key pair are read through the
    // worker's settings: unread with the database or a setting that won't load, they go unjudged.
    ...(f.profile === null || f.badWorkerSetting !== null
      ? unreadFlagItems(f.flags)
      : flagItems(f.flags)),
    ...(f.badWorkerSetting !== null ? [] : notificationItems(f.flags.pushSetUp, f.profile)),
    ...headlessShellItems(f.flags),
    ...switchItems(f.switches),
  ];
}

// The settings items only: what `pnpm start` checks before it starts anything (NS-295 slice 2).
export function settingsCheckItems(f: CheckFacts): CheckItem[] {
  return [...settingsItems(f.settings), ...badSettingItems(f.badWorkerSetting)];
}

// Only the problems, for `pnpm start` (its settings step and its check once the database is
// up): a setup with none prints nothing, so a good start stays quiet. With `todoHint`, one line
// says when something is still to set up, and where to see it.
export function renderProblems(
  items: CheckItem[],
  todoHint = false,
): { text: string; failed: boolean } {
  const problems = items.filter((i) => i.kind === "needed");
  if (problems.length === 0) {
    const todos = todoHint && items.some((i) => i.kind === "todo");
    return { text: todos ? TODO_HINT : "", failed: false };
  }
  return {
    text: [
      "Northstar can't start yet:",
      ...problems.map((p) => `  ✗ ${p.text}\n      ${"fix" in p ? p.fix : ""}`),
    ].join("\n"),
    failed: true,
  };
}

const TODO_HINT = "Some of Northstar isn't set up yet. To see what, run: pnpm beta:check";

// Not a failure: the worker runs without alerts, so this is something to fix, not a stop.
function alertItems(name: string | null): CheckItem[] {
  if (name === null) return [];
  return [
    {
      kind: "todo",
      text: `The setting ${name} in .env.app has a value Northstar can't use, so it sends no fresh-job alerts.`,
      fix: `Look up ${name} in .env.example and set it the way it shows, then stop Northstar with Ctrl-C and run: pnpm start`,
    },
  ];
}

function badSettingItems(name: string | null): CheckItem[] {
  if (name === null) return [];
  if (name === "") {
    return [
      {
        kind: "needed",
        text: "One of the worker settings in .env.app has a value Northstar can't use.",
        fix: "Compare the WORKER_, APPLY_, LLM_ and PUSH_ lines in .env.app with .env.example.",
      },
    ];
  }
  return [
    {
      kind: "needed",
      text: `The setting ${name} in .env.app has a value Northstar can't use.`,
      fix: `Look up ${name} in .env.example and set it the way it shows.`,
    },
  ];
}

function settingsItems(s: SettingsFacts): CheckItem[] {
  if (!s.appFile) {
    return [
      {
        kind: "needed",
        text: "Northstar's settings file (.env.app) isn't there yet.",
        fix: `See ${GUIDE}.`,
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
  // The two Google settings are one thing to set up: one line for both.
  const google = s.appMissing.filter((name) => name.startsWith("GOOGLE_OAUTH_"));
  for (const name of s.appMissing.filter((n) => !n.startsWith("GOOGLE_OAUTH_"))) {
    const needed = NEEDED_APP_SETTINGS.includes(name);
    items.push({
      kind: needed ? "needed" : "todo",
      text: settingWords(name),
      fix: `Set ${name} in .env.app (see ${GUIDE}).`,
    });
  }
  if (google.length > 0) {
    items.push({
      kind: "todo",
      text: settingWords("GOOGLE_OAUTH_CLIENT_ID"),
      fix: `Set ${google.join(" and ")} in .env.app (see ${GUIDE}).`,
    });
  }
  if (!s.ownerFile) {
    items.push({
      kind: "needed",
      text: "The database's own settings file (.env) isn't there yet.",
      fix: `See ${GUIDE}.`,
    });
  } else {
    for (const name of s.ownerMissing) {
      items.push({
        kind: "needed",
        text: `The database's settings file (.env) doesn't set ${name}.`,
        fix: `Set ${name} in .env (see ${GUIDE}).`,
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
    case "not_set_up":
      return [{ kind: "needed", text: "Northstar's database isn't set up yet.", fix: MIGRATE }];
    case "refused":
      return [
        {
          kind: "needed",
          text: "The database didn't accept Northstar's password.",
          // No README step names this (NS-430): pnpm start gives the login its password the
          // first time, and again whenever it makes .env.app's password anew. A start that stopped
          // before the login step leaves the new password unused, so a later start skips it: putting
          // change-me back makes that start write a fresh one and give it to the login.
          fix: "Run: pnpm start. It gives Northstar's database login the password in .env.app the first time, and again after .env.app is made anew. If it still isn't accepted, set the password in DATABASE_URL back to change-me, then run: pnpm start",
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
            fix: MIGRATE,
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

function profileItems(p: ProfileFacts | null, findingCompanies: boolean): CheckItem[] {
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
    "Open Northstar, then Settings, Your resume (http://northstar.localhost:3100/settings/resume), and pick the file.",
  );
  todo(
    p.contact,
    "Your contact details are in.",
    "Add your contact details for application forms.",
    "Open Northstar, then Settings, Your contact details (http://northstar.localhost:3100/settings/contact).",
  );
  // One country with all three eligibility details (NS-378).
  todo(
    p.requiredAnswers,
    `You've answered ${p.settings} common application question${p.settings === 1 ? "" : "s"}.`,
    "Choose a country and confirm whether you can work there and whether you need a visa sponsor now or in the future.",
    "Open Northstar, then Settings, Answers for application forms (http://northstar.localhost:3100/settings/answers).",
  );
  todo(
    p.preferences,
    "Your job preferences are set.",
    "Tell Northstar which jobs you want.",
    "Open Northstar, then Settings, What jobs you want (http://northstar.localhost:3100/settings/jobs).",
  );
  // A watch is needed only when Northstar has nowhere to find jobs (NS-430): finding companies
  // by itself counts, as Today's checklist counts it (`companySource`).
  if (p.watches > 0) {
    items.push({
      kind: "ok",
      text: `You're watching ${p.watches} compan${p.watches === 1 ? "y" : "ies"}.`,
    });
  } else if (findingCompanies) {
    items.push({ kind: "ok", text: "Northstar finds companies with jobs for you by itself." });
  } else {
    items.push({
      kind: "todo",
      text: "Pick at least one company to watch, or let Northstar find companies by itself.",
      fix: "Open Northstar, then Settings, Companies to watch (http://northstar.localhost:3100/settings/companies).",
    });
  }
  return items;
}

// Reading Gmail and Calendar on their own (NS-320 slice 4): optional, so never "needed".
const GOOGLE_PAGE =
  "Open Northstar, then Settings, Gmail and Calendar (http://northstar.localhost:3100/settings/google)";

function googleItems(p: ProfileFacts | null, setUp: boolean, claudeKey: boolean): CheckItem[] {
  if (p === null) return [];
  if (!setUp) {
    return [
      {
        kind: "info",
        text: "Reading Gmail and Calendar on its own: not set up. To set it up, add GOOGLE_READS_OAUTH_CLIENT_ID, GOOGLE_READS_OAUTH_CLIENT_SECRET and VAULT_MASTER_KEY_FILE to .env.app (see .env.example).",
      },
    ];
  }
  switch (p.google) {
    case "connected":
      // The inbox also needs the Claude key to sort email (ensureLoops starts it only then).
      return claudeKey
        ? [
            {
              kind: "ok",
              text: "Gmail and Calendar are connected: Northstar reads them on its own.",
            },
          ]
        : [
            {
              kind: "todo",
              text: "Gmail and Calendar are connected, but only your calendar is read on its own: sorting email needs your Claude key.",
              fix: "Put your Claude key in ANTHROPIC_API_KEY in .env.app, then stop Northstar with Ctrl-C and run: pnpm start",
            },
          ];
    case "broken":
      return [
        {
          kind: "todo",
          text: "Reconnect Gmail and Calendar: your Google sign-in stopped working, so Northstar can't read them.",
          fix: `${GOOGLE_PAGE}, and choose Reconnect.`,
        },
      ];
    case "not_connected":
      return [
        {
          kind: "todo",
          text: "Connect Gmail and Calendar, so Northstar reads new job email and interviews on its own.",
          fix: `${GOOGLE_PAGE}, and choose Connect.`,
        },
      ];
    case "unknown":
      return [
        {
          kind: "info",
          text: "Whether Gmail and Calendar are connected wasn't checked: the database has updates waiting.",
        },
      ];
  }
}

// Where the switches are turned on: the app's own page (NS-351, NS-319), never a settings file.
const FEATURES_PAGE =
  'Open Northstar, then Settings, "What Northstar does for you" (http://northstar.localhost:3100/settings/features), and turn it on.';

// Where an on switch's value came from: the app, the settings file, or the starting value
// (every switch starts on since NS-398, Paul on #842).
function whereOn(inApp: boolean, inFile: boolean, setting: string): string {
  if (inApp) return "turned on in the app";
  return inFile ? `${setting}=on in .env.app` : "on from the start";
}

// Since NS-378 a switch that keeps every application from going out is something to set up while
// it's off, never a quiet info line. Answer drafts stay optional (info).
function flagItems(flags: CheckFacts["flags"]): CheckItem[] {
  return [
    flags.boardPoll
      ? {
          kind: "ok",
          text: `Checking your job boards for new jobs: on (${whereOn(
            flags.boardPollInApp,
            flags.boardPollInFile,
            "WORKER_BOARD_POLL",
          )}).`,
        }
      : {
          kind: "todo",
          text: "Checking your job boards for new jobs is off, so Northstar finds no new jobs.",
          fix: FEATURES_PAGE,
        },
    flags.jobPipeline
      ? {
          kind: "ok",
          text: `Preparing applications for your approval: on (${whereOn(
            flags.jobPipelineInApp,
            flags.jobPipelineInFile,
            "WORKER_JOB_PIPELINE",
          )}).`,
        }
      : {
          kind: "todo",
          text: "Preparing applications is off, so nothing reaches you to approve.",
          fix: FEATURES_PAGE,
        },
    ...sendingItems(flags),
    // Turned on in the app since slice 3; the Claude key stays in the file.
    { kind: "info", text: draftsLine(flags) },
  ];
}

// With the database unread the switches are unknown: one line says so, and only the browser file,
// which needs no database, is still judged.
function unreadFlagItems(flags: CheckFacts["flags"]): CheckItem[] {
  return [
    {
      kind: "info",
      text: "Whether finding jobs, preparing, sending and notifications are on wasn't checked: fix the problems above first.",
    },
    ...browserFileItems(flags),
  ];
}

const RESTART = "then stop Northstar with Ctrl-C and run: pnpm start";

// A WORKER_CHROMIUM_PATH whose file isn't there or can't be run (NS-378). The path is never printed.
function browserFileItems(flags: CheckFacts["flags"]): CheckItem[] {
  if (flags.chromiumRuns !== false) return [];
  return [
    {
      kind: "todo",
      text: "WORKER_CHROMIUM_PATH in .env.app names a file that isn't there or can't be run, so Northstar can't send applications.",
      fix: `Set WORKER_CHROMIUM_PATH to where Chromium is installed (see .env.example), ${RESTART}`,
    },
  ];
}

// Sending applications (NS-319 slice 2, NS-378): turned on in the app, with a browser the worker
// can run from WORKER_CHROMIUM_PATH. A file that isn't there or can't be run is said here, before
// every submission fails its tries. The path itself is never printed.
function sendingItems(flags: CheckFacts["flags"]): CheckItem[] {
  const what = "Filling in and sending approved applications";
  const items: CheckItem[] = [...browserFileItems(flags)];
  if (!flags.applyBrowser) {
    items.push({
      kind: "todo",
      text: `${what} is off, so nothing you approve goes out.`,
      fix: flags.chromiumNamed
        ? FEATURES_PAGE
        : `${FEATURES_PAGE} Also set WORKER_CHROMIUM_PATH in .env.app to where Chromium is installed.`,
    });
  } else if (!flags.chromiumNamed) {
    items.push({
      kind: "todo",
      text: `${what} is on, but WORKER_CHROMIUM_PATH in .env.app doesn't say where Chromium is installed, so it can't run.`,
      fix: `Set WORKER_CHROMIUM_PATH in .env.app (see .env.example), ${RESTART}`,
    });
  } else if (flags.chromiumRuns === true) {
    const where = whereOn(
      flags.applyBrowserInApp,
      flags.applyBrowserInFile,
      "WORKER_APPLY_BROWSER",
    );
    items.push({ kind: "ok", text: `${what}: on (${where}).` });
  }
  return items;
}

// Notifications (NS-378): the worker sends them only with the PUSH_VAPID_* pair, and a browser
// gets them only once Paul turns them on there. Without both, nobody hears what waits for his OK.
function notificationItems(pushSetUp: boolean, p: ProfileFacts | null): CheckItem[] {
  // Unread with the database, like the profile: "Your profile wasn't checked" already says so.
  if (p === null) return [];
  if (!pushSetUp) {
    return [
      {
        kind: "todo",
        text: "Notifications aren't set up, so you won't hear when something waits for your OK.",
        fix: "Make the PUSH_VAPID_* key pair as .env.example shows, put the three lines in .env.app, then stop Northstar with Ctrl-C and run: pnpm start",
      },
    ];
  }
  // Unknown until its update is applied: the database's own line already says updates wait.
  if (p.pushSubscribed === null) return [];
  return p.pushSubscribed
    ? [{ kind: "ok", text: "Notifications are on in at least one browser." }]
    : [
        {
          kind: "todo",
          text: "Turn on notifications in a browser, so you hear when something waits for your OK.",
          fix: 'Open Northstar (http://northstar.localhost:3100) and choose "Turn on notifications".',
        },
      ];
}

// A headless shell starts, so nothing fails here, but job sites without their own adapter can
// only be finished by Paul (NS-344, ADR-0042): say so before the first submit does.
function headlessShellItems(flags: CheckFacts["flags"]): CheckItem[] {
  if (!flags.chromiumHeadlessShell) return [];
  return [
    {
      kind: "todo",
      text: "WORKER_CHROMIUM_PATH in .env.app names Playwright's headless shell. Northstar can't fill in forms on job sites it has no special support for with it, so those would all come to you.",
      fix: "Set WORKER_CHROMIUM_PATH to a full Chromium (in Playwright's folder, the chrome file under chromium-<version>, not chrome-headless-shell), then stop Northstar with Ctrl-C and run: pnpm start",
    },
  ];
}

function draftsLine(flags: CheckFacts["flags"]): string {
  const what = "Drafting answers to new application questions";
  const key = "ANTHROPIC_API_KEY in .env.app must hold your Claude key";
  if (flags.answerDrafts) {
    if (!flags.claudeKeyNamed) return `${what}: turned on, but it can't run until ${key}.`;
    const where = whereOn(
      flags.answerDraftsInApp,
      flags.answerDraftsInFile,
      "WORKER_ANSWER_DRAFTS",
    );
    return `${what}: on (${where}).`;
  }
  const open = 'To turn it on, open Settings in Northstar, then "What Northstar does for you"';
  return flags.claudeKeyNamed ? `${what}: off. ${open}.` : `${what}: off. ${open}; also, ${key}.`;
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
        text: `  ${switchWords(s.subsystem)} (${s.subsystem}): ${s.on ? "on" : "off"}`,
      }),
    ),
  ];
}

// A switch in words; a source or model switch by what it does, anything else by its name.
function switchWords(subsystem: string): string {
  const known = SWITCH_WORDS[subsystem];
  if (known !== undefined) return known;
  if (subsystem.startsWith("source:"))
    return `Reading ${capitalize(subsystem.slice(7))} job boards`;
  if (subsystem.startsWith("agent:")) return "A step that uses Claude";
  return "Another switch";
}

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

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
        ? `Northstar is ready to start. ${todo === 1 ? "One thing marked ○ still needs" : `${todo} things marked ○ still need`} setting up.`
        : "Northstar is ready to start, and everything is set up.";
  return {
    text: ["Checking Northstar's setup…", "", ...lines, "", summary].join("\n"),
    failed: needed > 0,
  };
}
