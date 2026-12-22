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

  // NS-602 slice 2: nothing was pressed, so the site is offered too, after answering in Northstar.
  it("offers to answer the questions first, then the site, then to prepare it again", () => {
    expect(actions("unmapped_required", false)).toEqual([
      FORWARD_WORDS.answer,
      FORWARD_WORDS.openSite,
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

  // NS-602 slice 2: a clear stop leads with finishing on the site (it had no way there before).
  it("opens the site first for a changed page it never pressed on, then prepares it again", () => {
    expect(actions("form_changed", false)).toEqual([
      FORWARD_WORDS.openSite,
      FORWARD_WORDS.retry,
      FORWARD_WORDS.submitted,
    ]);
  });

  // NS-602 slice 2: the safety line. Every stop, at either stage, pressed or not.
  it.each(cases)(
    "never offers to fill or a plain retry where $reason may have gone ($stage, pressed $pressed)",
    ({ reason, stage, pressed }) => {
      for (const oneClick of [false, true]) {
        const [card] = handoffCards([item(reason, stage, pressed)], true, [], oneClick);
        const kinds = (card?.actions ?? []).map((a) => a.kind);
        const plainRetry = (card?.actions ?? []).some((a) => a.kind === "retry" && !a.notSent);
        if (
          card?.checkSubmission ||
          (pressed && stage === "form" && MAY_HAVE_GONE.includes(reason))
        ) {
          expect([card?.prefill, kinds.includes("fill_open"), plainRetry]).toEqual([
            false,
            false,
            false,
          ]);
        }
      }
    },
  );

  // NS-602 slice 2: the stop-to-actions table in the spec, every reason pressed and not, with the
  // extension ready and one-click on. `retry!` is Paul's "It didn't go through" (asked once more).
  const kinds = (reason: string, pressed: boolean) =>
    (handoffCards([item(reason, "form", pressed)], true, [], true)[0]?.actions ?? []).map((a) =>
      a.kind === "retry" && a.notSent ? "retry!" : a.kind,
    );
  it.each([
    ["captcha", false, ["fill_open", "link", "retry", "submitted"]],
    ["captcha", true, ["link", "retry!", "submitted"]],
    ["mfa", false, ["retry", "link", "submitted"]],
    ["mfa", true, ["link", "retry!", "submitted"]],
    ["login", false, ["link", "retry", "submitted"]],
    ["login", true, ["link", "retry!", "submitted"]],
    ["unmapped_required", false, ["link", "fill_open", "link", "retry", "submitted"]],
    ["unmapped_required", true, ["link", "retry!", "submitted"]],
    ["form_changed", false, ["fill_open", "link", "retry", "submitted"]],
    ["form_changed", true, ["retry!", "submitted"]],
    ["driver_error", false, ["fill_open", "link", "retry", "submitted"]],
    ["driver_error", true, ["submitted", "retry!"]],
    ["no_confirmation", false, ["fill_open", "link", "retry", "submitted"]],
    ["no_confirmation", true, ["submitted", "retry!"]],
    ["outcome_unknown", false, ["fill_open", "link", "retry", "submitted"]],
    ["outcome_unknown", true, ["submitted", "retry!"]],
  ] as const)("gives a %s stop (pressed %s) exactly its steps", (reason, pressed, expected) => {
    expect(kinds(reason, pressed)).toEqual(expected);
  });

  it("treats a stop whose press the server didn't report as pressed, so it may have gone", () => {
    const { pressed: _, ...older } = item("no_confirmation", "form", true);
    const [card] = handoffCards([older as HandoffItem], true, [], true);
    expect([card?.checkSubmission, card?.actions.some((a) => a.kind === "fill_open")]).toEqual([
      true,
      false,
    ]);
  });

  // NS-602 slice 2 security review: never fill after a press, even at a person's check.
  it.each(["captcha", "mfa"])("never offers fill and open on a %s stop after a press", (reason) => {
    const [card] = handoffCards([item(reason, "form", true)], true, [], true);
    expect(card?.actions.some((a) => a.kind === "fill_open")).toBe(false);
  });

  it.each([
    ["form_changed", false],
    ["driver_error", false],
    ["outcome_unknown", false],
    ["unmapped_required", false],
  ] as const)(
    "offers to fill and open the site on a clear %s stop (pressed %s)",
    (reason, pressed) => {
      const [card] = handoffCards([item(reason, "form", pressed)], true, [], true);
      expect([card?.checkSubmission, card?.actions.some((a) => a.kind === "fill_open")]).toEqual([
        undefined,
        true,
      ]);
    },
  );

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
