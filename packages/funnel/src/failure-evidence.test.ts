import { createHash } from "node:crypto";
import type { EvidenceRow, EvidenceRows } from "@northstar/db";
import { canonicalJson } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { evidenceWindow, failureEvidence } from "./failure-evidence.js";

// The failure-evidence bundle (NS-550, ADR-0089): pure shaping over synthetic reader rows.

const NOW = new Date("2026-12-19T12:00:00Z");
const ID = "11111111-2222-4333-8444-555555555555";
const SHOT = "b".repeat(64);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const row = (over: Partial<EvidenceRow> = {}): EvidenceRow => ({
  submissionId: ID,
  ats: "greenhouse",
  reason: "form_changed",
  steps: [
    { step: "open", outcome: "done" },
    { step: "fill", outcome: "changed" },
  ],
  screenshotSha256: SHOT,
  pressed: true,
  handoffOutcome: "open",
  startedAt: new Date("2026-12-16T12:00:00Z"),
  finishedAt: new Date("2026-12-16T12:01:00Z"),
  ...over,
});

const rows = (list: EvidenceRow[], extra: Partial<EvidenceRows> = {}): EvidenceRows => ({
  rows: list,
  stoppedInWindow: list.length,
  capped: false,
  ...extra,
});

describe("failureEvidence (NS-550)", () => {
  it("names each stop by its id's SHA-256 and gives its codes, hash, press, handoff and times", () => {
    const bundle = failureEvidence(rows([row()]), NOW, 30);
    expect(bundle.items).toEqual([
      {
        ref: sha256(ID),
        ats: "greenhouse",
        reason: "form_changed",
        steps: [
          { step: "open", outcome: "done" },
          { step: "fill", outcome: "changed" },
        ],
        screenshotSha256: SHOT,
        pressed: true,
        handoffOutcome: "open",
        startedAt: "2026-12-16T12:00:00.000Z",
        finishedAt: "2026-12-16T12:01:00.000Z",
      },
    ]);
  });

  it("never carries the raw submission id anywhere in the bundle", () => {
    expect(JSON.stringify(failureEvidence(rows([row()]), NOW, 30)).includes(ID)).toBe(false);
  });

  it("reads every value outside its fixed list as other, never as the text", () => {
    const bundle = failureEvidence(
      rows([
        row({
          ats: "MARKER-ATS",
          reason: "MARKER-REASON",
          steps: [{ step: "MARKER-STEP", outcome: "MARKER-OUTCOME" }],
          screenshotSha256: "MARKER-HASH",
          handoffOutcome: "MARKER-OUTCOME",
        }),
      ]),
      NOW,
      30,
    );
    expect([bundle.items[0], JSON.stringify(bundle).includes("MARKER")]).toEqual([
      {
        ref: sha256(ID),
        ats: "other",
        reason: "other",
        steps: [{ step: "other", outcome: "other" }],
        screenshotSha256: null,
        pressed: true,
        handoffOutcome: "other",
        startedAt: "2026-12-16T12:00:00.000Z",
        finishedAt: "2026-12-16T12:01:00.000Z",
      },
      false,
    ]);
  });

  it("reads stored steps that aren't a list as no steps", () => {
    const bundle = failureEvidence(rows([row({ steps: null })]), NOW, 30);
    expect(bundle.items[0]?.steps).toEqual([]);
  });

  it("totals the items by reason, ATS, step and outcome, handoff, press and screenshot", () => {
    const second = "22222222-2222-4333-8444-555555555555";
    const bundle = failureEvidence(
      rows([
        row(),
        row({
          submissionId: second,
          ats: "lever",
          reason: "captcha",
          steps: [{ step: "open", outcome: "challenge" }],
          screenshotSha256: null,
          pressed: false,
          handoffOutcome: null,
        }),
      ]),
      NOW,
      30,
    );
    expect(bundle.totals).toEqual({
      items: 2,
      byReason: { captcha: 1, form_changed: 1 },
      byAts: { greenhouse: 1, lever: 1 },
      byStepOutcome: { "fill:changed": 1, "open:challenge": 1, "open:done": 1 },
      byHandoffOutcome: { none: 1, open: 1 },
      pressed: 1,
      withScreenshot: 1,
    });
  });

  it("gives the same rows at the same time the same bundle hash, and the hash is of the rest", () => {
    const one = failureEvidence(rows([row()]), NOW, 30);
    const two = failureEvidence(rows([row()]), NOW, 30);
    const { bundleSha256, ...rest } = one;
    expect([one.bundleSha256 === two.bundleSha256, bundleSha256]).toEqual([
      true,
      sha256(canonicalJson(rest)),
    ]);
  });

  it("checks out from a copy whose keys come in any order", () => {
    const { bundleSha256, ...rest } = failureEvidence(rows([row()]), NOW, 30);
    // A copy rebuilt with every object's keys reversed, as another tool might write the file.
    const reversed = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(reversed)
        : v !== null && typeof v === "object"
          ? Object.fromEntries(
              Object.entries(v)
                .reverse()
                .map(([k, x]) => [k, reversed(x)]),
            )
          : v;
    expect(sha256(canonicalJson(reversed(rest)))).toBe(bundleSha256);
  });

  it("carries the window, the cap and the count of every stop in the window", () => {
    const bundle = failureEvidence(rows([row()], { stoppedInWindow: 600, capped: true }), NOW, 30);
    expect([
      bundle.format,
      bundle.generatedAt,
      bundle.window,
      bundle.capped,
      bundle.stoppedInWindow,
    ]).toEqual([
      "northstar.failure-evidence/1",
      "2026-12-19T12:00:00.000Z",
      { days: 30, since: "2026-11-19T12:00:00.000Z" },
      true,
      600,
    ]);
  });
});

describe("evidenceWindow (NS-550)", () => {
  it("is 30 days by default and holds a request to 7 to 365 whole days", () => {
    expect([
      evidenceWindow(NOW).days,
      evidenceWindow(NOW, 3).days,
      evidenceWindow(NOW, 900).days,
      evidenceWindow(NOW, 12.5).days,
    ]).toEqual([30, 7, 365, 30]);
  });
});
