import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FailureEvidence } from "../app/health/failure-evidence";
import { TIMED_OUT_MESSAGE } from "./client-fetch";
import {
  EVIDENCE_BUTTON,
  evidenceErrorWords,
  evidenceFileName,
  evidenceSavedWords,
  fetchEvidence,
} from "./failure-evidence";
import { REACH_FAILED } from "./plain-words";

// Status's failure-evidence download (NS-550 slice 2): the request, the check before saving, the
// file's name and the words. Synthetic bundles only.

const BUNDLE = {
  format: "northstar.failure-evidence/1",
  window: { days: 30, since: "2026-11-19T12:00:00.000Z" },
  items: [{ ref: "a".repeat(64) }, { ref: "b".repeat(64) }],
  bundleSha256: "c".repeat(64),
};

// A fake of apiFetch that records what was asked and answers with the given status and text.
function fake(status: number, text: string) {
  const asked: { path: string; init: RequestInit }[] = [];
  const post = async (path: string, init: RequestInit) => {
    asked.push({ path, init });
    return new Response(text, { status });
  };
  return { asked, post };
}

describe("fetchEvidence (NS-550)", () => {
  it("posts once to the export and gives back the file's text exactly as the API sent it", async () => {
    const text = JSON.stringify(BUNDLE, null, 0);
    const { asked, post } = fake(200, text);
    const result = await fetchEvidence(post);
    expect([result, asked.map((a) => [a.path, a.init.method, a.init.body])]).toEqual([
      { ok: true, text, items: 2, days: 30 },
      [["/api/evidence/export", "POST", "{}"]],
    ]);
  });

  it("says Paul was signed out on a 401", async () => {
    const result = await fetchEvidence(fake(401, '{"error":"unauthenticated"}').post);
    expect(result).toEqual({ ok: false, message: "You've been signed out. Sign in again." });
  });

  it("saves nothing when the export fails or answers anything but the evidence file", async () => {
    const results = await Promise.all([
      fetchEvidence(fake(503, '{"error":"unavailable"}').post),
      fetchEvidence(fake(200, "not json").post),
      fetchEvidence(fake(200, JSON.stringify({ ...BUNDLE, format: "something-else" })).post),
      fetchEvidence(fake(200, JSON.stringify({ ...BUNDLE, items: "x" })).post),
      fetchEvidence(fake(200, JSON.stringify({ ...BUNDLE, window: undefined })).post),
      fetchEvidence(fake(200, JSON.stringify({ ...BUNDLE, window: { days: "30" } })).post),
      fetchEvidence(fake(200, "null").post),
    ]);
    const notNow = {
      ok: false,
      message: "The file can't be made right now. Nothing is lost. Try again in a minute.",
    };
    expect(results).toEqual([notNow, notNow, notNow, notNow, notNow, notNow, notNow]);
  });
});

describe("the file and its words (NS-550)", () => {
  it("names the file by the browser's own day", () => {
    expect(evidenceFileName(new Date(2026, 11, 9, 23, 30))).toBe(
      "northstar-failure-evidence-2026-12-09.json",
    );
  });

  it("says how many stopped applications the file covers", () => {
    expect([
      evidenceSavedWords(0, 30),
      evidenceSavedWords(1, 30),
      evidenceSavedWords(4, 30),
    ]).toEqual([
      "Saved. No application stopped in the last 30 days.",
      "Saved. It covers 1 application from the last 30 days.",
      "Saved. It covers 4 applications from the last 30 days.",
    ]);
  });

  it("says a timed-out export may have gone through, and anything else couldn't reach it", () => {
    expect([
      evidenceErrorWords(new DOMException("slow", "TimeoutError")),
      evidenceErrorWords(new TypeError("Failed to fetch")),
    ]).toEqual([TIMED_OUT_MESSAGE, REACH_FAILED]);
  });

  it("shows the card folded with its button, and the button isn't the page's main one", () => {
    const html = renderToStaticMarkup(createElement(FailureEvidence));
    expect([
      html.includes("<details"),
      html.includes(EVIDENCE_BUTTON),
      html.includes('class="primary"'),
    ]).toEqual([true, true, false]);
  });
});
