import { describe, expect, it } from "vitest";
import {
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
  const items = setupChecklist({ ...nothing, googleWorking: false });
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

  it("gives each step one next step, a page or what to type", () => {
    for (const item of setupChecklist(nothing)) {
      if (item.step.kind === "page") expect(item.step.href.startsWith("/")).toBe(true);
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
      ["contact", "factualAnswers", "preferences", "watchedBoard", "notifications", "running"],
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
});

describe("SetupBody", () => {
  it("accepts the seven yes-or-no answers and drops anything else", () => {
    const parsed = SetupBody.parse({ ...nothing, email: "someone@example.com" });
    expect(parsed).toEqual(nothing);
  });

  it("refuses an answer that isn't yes or no", () => {
    expect(SetupBody.safeParse({ ...nothing, resume: "yes" }).success).toBe(false);
  });
});
