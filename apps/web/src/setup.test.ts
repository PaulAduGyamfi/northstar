import { describe, expect, it } from "vitest";
import {
  mainSetup,
  optionalSteps,
  SETUP_UNREADABLE,
  SetupBody,
  type SetupView,
  setupChecklist,
  todaySetup,
} from "./setup.js";

const nothing: SetupView = {
  resume: false,
  contact: false,
  address: false,
  factualAnswers: false,
  preferences: false,
  companySource: false,
  notifications: false,
  running: false,
  // A new person hasn't connected Google, which is no problem.
  googleWorking: true,
  googleConnected: false,
  findingJobs: false,
  preparing: false,
  sending: false,
  browserReady: false,
  // Nothing is paused for a new person.
  sendingUnpaused: true,
  claudeKey: false,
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
  const items = [...setupChecklist(facts), ...optionalSteps(facts, true)];
  const texts = items.flatMap((i) => [i.title, i.why, i.step.label]);
  return [...texts, SETUP_UNREADABLE];
}

describe("setupChecklist", () => {
  it("asks a new person only for what Northstar can't know, in the order they give it", () => {
    // Every switch starts on (NS-398) and `pnpm start` runs Northstar and sets the key.
    const fresh = { ...nothing, claudeKey: true, running: true, companySource: true };
    const on = { findingJobs: true, preparing: true, sending: true, browserReady: true };
    expect(setupChecklist({ ...fresh, ...on }).map((i) => i.key)).toEqual([
      "resume",
      "contact",
      "address",
      "factualAnswers",
      "preferences",
    ]);
  });

  it("lists every step in order when nothing at all is set up", () => {
    expect(setupChecklist(nothing).map((i) => i.key)).toEqual([
      "claudeKey",
      "resume",
      "contact",
      "address",
      "factualAnswers",
      "preferences",
      "companySource",
      "findingJobs",
      "preparing",
      "sending",
      "running",
    ]);
  });

  it("drops the steps that are done and keeps the rest in order", () => {
    const left = setupChecklist({
      ...nothing,
      claudeKey: true,
      resume: true,
      preferences: true,
      running: true,
    });
    expect(left.map((i) => i.key)).toEqual([
      "contact",
      "address",
      "factualAnswers",
      "companySource",
      "findingJobs",
      "preparing",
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

  it("never asks a person to type a command", () => {
    for (const item of [...setupChecklist(nothing), ...optionalSteps(nothing, true)]) {
      expect(item.step.label, item.key).not.toMatch(/\bpnpm\b|terminal|\bnode\b/i);
    }
  });

  it("sends every step to a page in the app, but the Claude key, which the start asks for", () => {
    const notes = setupChecklist(nothing)
      .filter((i) => i.step.kind !== "page")
      .map((i) => [i.key, i.step.label]);
    expect(notes).toEqual([
      ["claudeKey", "Stop Northstar and start it again. It will ask for your key."],
    ]);
    for (const item of setupChecklist(nothing)) {
      if (item.step.kind === "page") expect(item.step.href.startsWith("/")).toBe(true);
    }
  });

  it("sends a person to Settings, Your resume to add a resume", () => {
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

  it("sends a person to the postal address card on the contact details page", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "address")?.step).toEqual({
      kind: "page",
      href: "/settings/contact#address",
      label: "Add it in Settings, Your contact details",
    });
  });

  it("sends a person to Settings, What jobs you want to choose jobs", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "preferences")?.step).toEqual({
      kind: "page",
      href: "/settings/jobs",
      label: "Choose them in Settings, What jobs you want",
    });
  });

  it("sends a person to Settings, Answers for application forms", () => {
    expect(setupChecklist(nothing).find((i) => i.key === "factualAnswers")?.step).toEqual({
      kind: "page",
      href: "/settings/answers",
      label: "Answer them in Settings, Answers for application forms",
    });
  });

  it("sends a stopped Northstar to Status, which says which part stopped and why", () => {
    expect(setupChecklist({ ...everything, running: false })[0]?.step).toEqual({
      kind: "page",
      href: "/health",
      label: "See why on Status",
    });
  });

  it("names the steps in everyday words", () => {
    const titles = setupChecklist(nothing).map((i) => i.title);
    expect(titles).toContain("Add your resume");
    expect(titles).toContain("Add your contact details");
    expect(titles).toContain("Add your postal address");
    expect(titles).toContain("Tell Northstar what jobs you want");
  });

  it("uses none of the words a non-technical person would have to ask about", () => {
    for (const text of allWords()) {
      for (const word of BANNED) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(text), `"${word}" in "${text}"`).toBe(false);
      }
    }
  });
});

describe("optionalSteps", () => {
  it("offers Gmail and Calendar and notifications, never as steps that block setup", () => {
    const keys = optionalSteps(nothing, true).map((i) => i.key);
    expect([keys, setupChecklist(nothing).some((i) => keys.includes(i.key))]).toEqual([
      ["googleConnected", "notifications"],
      false,
    ]);
  });

  it("sends a person to Settings, Gmail and Calendar to connect them", () => {
    expect(optionalSteps(nothing)[0]?.step).toEqual({
      kind: "page",
      href: "/settings/google",
      label: "Connect them in Settings, Gmail and Calendar",
    });
  });

  it("offers notifications only once their keys are set, so it never points at a missing button", () => {
    const has = (keys: boolean | null) =>
      optionalSteps(nothing, keys).some((i) => i.key === "notifications");
    expect([has(true), has(false), has(null)]).toEqual([true, false, false]);
  });

  it("drops what is done", () => {
    expect(optionalSteps({ ...nothing, googleConnected: true, notifications: true }, true)).toEqual(
      [],
    );
  });

  it("doesn't offer connecting again while a connected sign-in needs reconnecting", () => {
    const facts = { ...everything, googleWorking: false, googleConnected: true };
    expect(optionalSteps(facts, true)).toEqual([]);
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

  it("doesn't ask for a browser while Northstar isn't running, only says it isn't", () => {
    expect(only({ browserReady: false, running: false })).toEqual(["running"]);
  });

  it("isn't complete while sending is paused on Status", () => {
    expect(only({ sendingUnpaused: false })).toEqual(["sendingUnpaused"]);
  });

  it("asks for a company to watch only once finding new companies is off and none is watched", () => {
    const step = setupChecklist({ ...everything, companySource: false })[0];
    expect([step?.key, step?.step.kind === "page" && step.step.href]).toEqual([
      "companySource",
      "/settings/companies",
    ]);
  });

  it("isn't complete without a Claude key", () => {
    expect(only({ claudeKey: false })).toEqual(["claudeKey"]);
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

  it("sends a pause to Status", () => {
    const step = setupChecklist({ ...everything, sendingUnpaused: false })[0]?.step;
    expect(step?.kind === "page" ? step.href : step).toBe("/health");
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

describe("todaySetup (NS-296)", () => {
  it("lists nothing when everything is set up", () => {
    expect(todaySetup({ kind: "ok", body: everything }, true)).toEqual({
      kind: "read",
      left: [],
      optional: [],
    });
  });

  it("lists what's left in order, and the optional steps apart", () => {
    const view = todaySetup({
      kind: "ok",
      body: { ...everything, resume: false, googleConnected: false },
    });
    expect(
      view.kind === "read" ? [view.left.map((i) => i.key), view.optional.map((i) => i.key)] : view,
    ).toEqual([["resume"], ["googleConnected"]]);
  });

  it("says the setup can't be checked when the read failed, whatever the reason", () => {
    const failed = [
      todaySetup({ kind: "error", status: 503 }),
      todaySetup({ kind: "unreachable" }),
      todaySetup({ kind: "signed_out" }),
    ];
    expect(failed).toEqual(Array(3).fill({ kind: "unreadable", line: SETUP_UNREADABLE }));
  });

  it("passes the keys' answer through to the optional notifications step", () => {
    const read = (keys: boolean) => {
      const view = todaySetup({ kind: "ok", body: nothing }, keys);
      return view.kind === "read" && view.optional.some((i) => i.key === "notifications");
    };
    expect([read(true), read(false)]).toEqual([true, false]);
  });

  it("sends a person to the notifications control further down Activity", () => {
    expect(optionalSteps(nothing, true).find((i) => i.key === "notifications")?.step).toEqual({
      kind: "page",
      href: "/#notifications",
      label: "Use “Turn on notifications” further down this page",
    });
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
