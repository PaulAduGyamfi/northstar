import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { handsIntro } from "./activity-feed";
import {
  FORWARD_WORDS,
  type HandoffItem,
  handoffCards,
  KIND_OF,
  MAY_HAVE_GONE,
  REASONS,
} from "./handoffs";

// NS-420: every stop a run can hand to Paul has its own words and a step that moves it forward,
// at either stage and whether or not submit was pressed. The reasons are read from the domain's
// own list (the web app can't import it), so a new reason without words or a step fails here.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = readFileSync(join(ROOT, "packages/domain/src/apply-package.ts"), "utf8");
const listed = source.slice(
  source.indexOf("export const NEEDS_HUMAN_REASONS = ["),
  source.indexOf("] as const;", source.indexOf("export const NEEDS_HUMAN_REASONS = [")),
);
const REASON_CODES = [...listed.matchAll(/^\s+"([a-z_]+)",$/gm)].map((m) => m[1] ?? "");

const APPLICATION = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
const item = (reason: string, stage: string, pressed: boolean): HandoffItem => ({
  handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
  applicationId: APPLICATION,
  ats: "greenhouse",
  reason,
  applyUrl: "https://boards.example.com/acme/jobs/1",
  stage,
  pressed,
  createdAt: "2026-12-10T12:00:00Z",
});

const cases = REASON_CODES.flatMap((reason) =>
  (["form", "account"] as const).flatMap((stage) =>
    [false, true].map((pressed) => ({ reason, stage, pressed })),
  ),
);

describe("every stop reason's card (NS-420)", () => {
  it("reads the domain's reasons", () => {
    expect(REASON_CODES).toContain("captcha");
    expect(REASON_CODES).toContain("outcome_unknown");
    expect(REASON_CODES.length).toBeGreaterThanOrEqual(10);
  });

  it.each(REASON_CODES)("has its own words and kind for %s", (reason) => {
    expect([
      Object.hasOwn(REASONS, reason),
      reason === "status_conflict" || Object.hasOwn(KIND_OF, reason),
    ]).toEqual([true, true]);
  });

  it.each(cases)(
    "gives $reason at the $stage stage (pressed: $pressed) a step forward that isn't giving up",
    ({ reason, stage, pressed }) => {
      const [card] = handoffCards([item(reason, stage, pressed)], false);
      const first = card?.actions[0];
      expect(first === undefined ? "none" : first.kind).not.toBe("none");
    },
  );

  it.each(cases.filter((c) => c.pressed && c.stage === "form"))(
    "never offers a plain retry once submit was pressed ($reason)",
    ({ reason }) => {
      const [card] = handoffCards([item(reason, "form", true)], false);
      const retries = (card?.actions ?? []).filter((a) => a.kind === "retry");
      expect(retries.every((a) => a.kind === "retry" && a.notSent)).toBe(true);
    },
  );
});

describe("the line over Finish it yourself, per stop reason (NS-431)", () => {
  const intro = (reason: string, stage: string, pressed: boolean) =>
    handsIntro(handoffCards([item(reason, stage, pressed)], false));

  it.each(cases)(
    "blames a person-check for $reason only when it is one (stage $stage, pressed: $pressed)",
    ({ reason, stage, pressed }) => {
      expect(
        intro(reason, stage, pressed).toLowerCase().includes("a check only you can pass"),
      ).toBe(reason === "captcha");
    },
  );

  it.each(cases.filter((c) => c.stage === "form"))(
    "says $reason may have gone out exactly when the form may have (pressed: $pressed)",
    ({ reason, pressed }) => {
      expect(intro(reason, "form", pressed).includes("may have gone out")).toBe(
        MAY_HAVE_GONE.includes(reason) && pressed,
      );
    },
  );
});

describe("the forward steps by kind", () => {
  const actions = (reason: string, pressed: boolean, stage = "form") =>
    handoffCards([item(reason, stage, pressed)], false)[0]?.actions.map((a) => a.label);

  it("asks Paul whether it went through when it may have gone", () => {
    expect(actions("no_confirmation", true)).toEqual([
      FORWARD_WORDS.wentThrough,
      FORWARD_WORDS.notSent,
    ]);
  });

  it("offers to answer the questions first, then to prepare it again", () => {
    expect(actions("unmapped_required", false)).toEqual([
      FORWARD_WORDS.answer,
      FORWARD_WORDS.retry,
      FORWARD_WORDS.submitted,
    ]);
  });

  it("offers I've verified it before a press on a code step", () => {
    expect(actions("mfa", false)).toEqual([
      FORWARD_WORDS.verified,
      FORWARD_WORDS.openSite,
      FORWARD_WORDS.submitted,
    ]);
  });

  it("opens the site first for a person check", () => {
    expect(actions("captcha", false)).toEqual([
      FORWARD_WORDS.openSite,
      FORWARD_WORDS.retry,
      FORWARD_WORDS.submitted,
    ]);
  });

  it("prepares a changed page again", () => {
    expect(actions("form_changed", false)).toEqual([FORWARD_WORDS.retry, FORWARD_WORDS.submitted]);
  });

  it("offers My account is ready alone at an account step", () => {
    expect(actions("account", false, "account")).toEqual(["My account is ready"]);
  });

  it("links to the application's own answers page", () => {
    const [card] = handoffCards([item("unmapped_required", "form", false)], false);
    expect(card?.actions[0]).toEqual({
      kind: "link",
      label: FORWARD_WORDS.answer,
      href: `/pipeline/${APPLICATION}/answers`,
    });
  });
});
