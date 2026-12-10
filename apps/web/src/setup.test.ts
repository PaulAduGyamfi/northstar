import { describe, expect, it } from "vitest";
import {
  mainSetup,
  runningLine,
  SETUP_UNREADABLE,
  SetupBody,
  type SetupView,
  setupChecklist,
  todaySetup,
} from "./setup.js";

const nothing: SetupView = {
  resume: false,
  contact: false,
  factualAnswers: false,
  preferences: false,
  watchedBoard: false,
  notifications: false,
  running: false,
  // A new person hasn't connected Google, which is no problem.
  googleWorking: true,
  findingJobs: false,
  preparing: false,
  sending: false,
  browserReady: false,
  // Nothing is paused for a new person.
  sendingUnpaused: true,
  claudeKey: false,
  companyDomains: false,
};
const everything: SetupView = Object.fromEntries(
  Object.keys(nothing).map((k) => [k, true]),
) as SetupView;

// #494's list of words a non-technical person would have to ask about.
const BANNED = [
  "package",
  "payload",
  "gate",
  "kill switch",
  "breaker",
  "dead letter",
  "subsystem",
  "worker",
  "temporal",
  "atom",
  "canonical",
  "tenant",
  "ats",
  "idempotency",
  "migration",
  "api",
];

function allWords(): string[] {
  const facts = {
    ...nothing,
    googleWorking: false,
    sending: true,
    running: true,
    sendingUnpaused: false,
  };
  // With notifications' keys set and missing, so both versions of that step are checked.
  const items = [...setupChecklist(facts), ...setupChecklist(facts, false)];
  const texts = items.flatMap((i) => [
    i.title,
    i.why,
    i.step.label,
    ...(i.step.kind === "commands" ? i.step.commands : []),
  ]);
  return [
    ...texts,
    runningLine({ running: true }),
    runningLine({ running: false }),
    SETUP_UNREADABLE,
  ];
}

describe("setupChecklist", () => {
  it("lists every step in the order a new person does them when nothing is set up", () => {
    expect(setupChecklist(nothing).map((i) => i.key)).toEqual([
      "resume",
      "contact",
      "factualAnswers",
      "preferences",
      "watchedBoard",
      "notifications",
      "claudeKey",
      "findingJobs",
      "preparing",
      "companyDomains",
      "sending",
      "running",
    ]);
  });

  it("drops the steps that are done and keeps the rest in order", () => {
    const left = setupChecklist({ ...nothing, resume: true, preferences: true, running: true });
    expect(left.map((i) => i.key)).toEqual([
      "contact",
      "factualAnswers",
      "watchedBoard",
      "notifications",
      "claudeKey",
      "findingJobs",
      "preparing",
      "companyDomains",
      "sending",
    ]);
  });

  it("puts reconnecting Gmail and Calendar first once Google refused the sign-in (NS-320)", () => {
    const left = setupChecklist({ ...everything, googleWorking: false });
    expect(left.map((i) => [i.key, i.title, i.step.kind === "page" && i.step.href])).toEqual([
      ["googleWorking", "Reconnect Gmail and Calendar", "/settings/google"],
    ]);
  });

  it("is empty when everything is set up", () => {
    expect(setupChecklist(everything)).toEqual([]);
  });

  it("gives each step one next step, a page, what to type or a section of the guide", () => {
    for (const item of [...setupChecklist(nothing), ...setupChecklist(nothing, false)]) {
      if (item.step.kind === "page") expect(item.step.href.startsWith("/")).toBe(true);
      else if (item.step.kind === "guide") expect(item.step.label).toContain("in the setup guide");
      else expect(item.step.commands.length).toBeGreaterThan(0);
    }
  });

  it("keeps every fill-in placeholder inside quotes so an unfilled paste isn't read as a file", () => {
    for (const item of setupChecklist(nothing)) {
      if (item.step.kind !== "commands") continue;
      for (const command of item.step.commands) {
        expect(command.replace(/"[^"]*"/g, ""), command).not.toMatch(/[<>]/);
      }
    }
  });

  it("sends a person to Settings, Your resume to add a resume, not to a terminal", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "resume")?.step).toEqual({
      kind: "page",
      href: "/settings/resume",
      label: "Add it in Settings, Your resume",
    });
  });

  it("sends a person to Settings, Your contact details for contact details", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "contact")?.step).toEqual({
      kind: "page",
      href: "/settings/contact",
      label: "Add them in Settings, Your contact details",
    });
  });

  it("sends a person to Settings, What jobs you want to choose jobs, not to a terminal", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "preferences")?.step).toEqual({
      kind: "page",
      href: "/settings/jobs",
      label: "Choose them in Settings, What jobs you want",
    });
  });

  it("sends a person to Settings, Companies to watch to pick companies, not to a terminal", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "watchedBoard")?.step).toEqual({
      kind: "page",
      href: "/settings/companies",
      label: "Add them in Settings, Companies to watch",
    });
  });

  it("sends a person to Settings, Answers for application forms, not to a terminal", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "factualAnswers")?.step).toEqual({
      kind: "page",
      href: "/settings/answers",
      label: "Answer them in Settings, Answers for application forms",
    });
  });

  it("names the steps in everyday words", () => {
    const titles = setupChecklist(nothing).map((i) => i.title);
    expect(titles).toContain("Add your resume");
    expect(titles).toContain("Add your contact details");
    expect(titles).toContain("Tell Northstar what jobs you want");
    expect(titles).toContain("Pick companies to watch");
    expect(titles).toContain("Turn on notifications");
    expect(titles).toContain("Start Northstar");
  });

  it("uses none of the words a non-technical person would have to ask about", () => {
    for (const text of allWords()) {
      for (const word of BANNED) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(text), `"${word}" in "${text}"`).toBe(false);
      }
    }
  });
});

describe("setupChecklist: what stops an application from going out (NS-377)", () => {
  // Everything else done, so only the step under test is left.
  const only = (changes: Partial<SetupView>) =>
    setupChecklist({ ...everything, ...changes }).map((i) => i.key);

  it("isn't complete while checking for new jobs is off", () => {
    expect(only({ findingJobs: false })).toEqual(["findingJobs"]);
  });

  it("isn't complete while preparing applications is off", () => {
    expect(only({ preparing: false })).toEqual(["preparing"]);
  });

  it("isn't complete while sending applications is off", () => {
    expect(only({ sending: false, browserReady: false })).toEqual(["sending"]);
  });

  it("asks for a browser once sending is on and Northstar runs but can't open one", () => {
    expect(only({ browserReady: false })).toEqual(["browserReady"]);
  });

  it("doesn't ask for a browser while Northstar isn't running, only to start it", () => {
    expect(only({ browserReady: false, running: false })).toEqual(["running"]);
  });

  it("isn't complete while sending is paused on Status", () => {
    expect(only({ sendingUnpaused: false })).toEqual(["sendingUnpaused"]);
  });

  it("isn't complete without a Claude key", () => {
    expect(only({ claudeKey: false })).toEqual(["claudeKey"]);
  });

  it("isn't complete until a company has a web address", () => {
    expect(only({ companyDomains: false })).toEqual(["companyDomains"]);
  });

  it("sends each switch to What Northstar does for you", () => {
    const steps = setupChecklist(nothing)
      .filter((i) => ["findingJobs", "preparing", "sending"].includes(i.key))
      .map((i) => (i.step.kind === "page" ? i.step.href : i.step.kind));
    expect(steps).toEqual(["/settings/features", "/settings/features", "/settings/features"]);
  });

  it("sends a missing browser to Status, which names its cause and fix", () => {
    const step = setupChecklist({ ...everything, browserReady: false })[0]?.step;
    expect(step).toEqual({ kind: "page", href: "/health", label: "See what to fix on Status" });
  });

  it("asks for a company's web address only after the steps that save jobs", () => {
    const keys = setupChecklist(nothing).map((i) => i.key);
    expect(keys.indexOf("companyDomains")).toBe(keys.indexOf("preparing") + 1);
  });

  it("sends a settings-file step to the setup guide and the read-only check", () => {
    const step = setupChecklist(nothing).find((i) => i.key === "claudeKey")?.step;
    expect(
      step?.kind === "commands" ? [step.label.includes("Turning things on"), step.commands] : step,
    ).toEqual([true, ["pnpm beta:check"]]);
  });

  it("sends a pause to Status and a web address to its Settings page", () => {
    const href = (key: string) => {
      const step = setupChecklist({ ...nothing, sendingUnpaused: false }).find(
        (i) => i.key === key,
      )?.step;
      return step?.kind === "page" ? step.href : null;
    };
    expect([href("sendingUnpaused"), href("companyDomains")]).toEqual([
      "/health",
      "/settings/domains",
    ]);
  });
});

describe("mainSetup (NS-377)", () => {
  it("never lets a pause Paul chose or the browser step take Today's main button", () => {
    const left = setupChecklist({ ...everything, sendingUnpaused: false, browserReady: false });
    expect([left.map((i) => i.key), mainSetup(left)]).toEqual([
      ["browserReady", "sendingUnpaused"],
      [],
    ]);
  });

  it("keeps every other step that's left, in order", () => {
    const left = setupChecklist({ ...everything, resume: false, sendingUnpaused: false });
    expect(mainSetup(left).map((i) => i.key)).toEqual(["resume"]);
  });
});

describe("runningLine", () => {
  it("says whether Northstar is running and how to start it", () => {
    expect(runningLine({ running: true })).toBe("Northstar is running.");
    expect(runningLine({ running: false })).toBe(
      "Northstar is paused. The last step below shows how to start it.",
    );
  });
});

describe("todaySetup (NS-296)", () => {
  it("says Northstar is running and lists nothing when everything is set up", () => {
    expect(todaySetup({ kind: "ok", body: everything })).toEqual({
      kind: "read",
      running: "Northstar is running.",
      left: [],
    });
  });

  it("lists what's left in order, with the paused line pointing at the last step", () => {
    const view = todaySetup({ kind: "ok", body: { ...nothing, resume: true } });
    expect(view.kind === "read" ? [view.running, view.left.map((i) => i.key)] : view).toEqual([
      "Northstar is paused. The last step below shows how to start it.",
      [
        "contact",
        "factualAnswers",
        "preferences",
        "watchedBoard",
        "notifications",
        "claudeKey",
        "findingJobs",
        "preparing",
        "companyDomains",
        "sending",
        "running",
      ],
    ]);
  });

  it("says the setup can't be checked when the read failed, whatever the reason", () => {
    const failed = [
      todaySetup({ kind: "error", status: 503 }),
      todaySetup({ kind: "unreachable" }),
      todaySetup({ kind: "signed_out" }),
    ];
    expect(failed).toEqual(Array(3).fill({ kind: "unreadable", line: SETUP_UNREADABLE }));
  });

  it("sends a person to the notifications control further down Today", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "notifications")?.step).toEqual({
      kind: "page",
      href: "/#notifications",
      label: "Use “Turn on notifications” further down this page",
    });
  });

  it("sends a person to the guide for notifications' keys while there is no button to press yet", () => {
    const step = (keys: boolean | null) =>
      setupChecklist(nothing, keys).find((i) => i.key === "notifications")?.step;
    expect([step(false), step(true)?.kind, step(null)?.kind]).toEqual([
      {
        kind: "guide",
        label:
          'Follow "Turn on notifications" in the setup guide to make the keys it needs, then start Northstar again.',
      },
      "page",
      "page",
    ]);
  });

  it("passes the keys' answer through Today's checklist", () => {
    const read = todaySetup({ kind: "ok", body: nothing }, false);
    expect(
      read.kind === "read" && read.left.find((i) => i.key === "notifications")?.step.kind,
    ).toBe("guide");
  });
});

describe("SetupBody", () => {
  it("accepts the yes-or-no answers and drops anything else", () => {
    const parsed = SetupBody.parse({ ...nothing, email: "someone@example.com" });
    expect(parsed).toEqual(nothing);
  });

  it("refuses an answer that isn't yes or no", () => {
    expect(SetupBody.safeParse({ ...nothing, resume: "yes" }).success).toBe(false);
  });
});
