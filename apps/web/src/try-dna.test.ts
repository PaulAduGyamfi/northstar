import { describe, expect, it } from "vitest";
import { REACH_FAILED } from "./plain-words";
import {
  answerOf,
  fileProblem,
  MAX_FILE_BYTES,
  previewRequest,
  reportRows,
  TIMED_OUT_LINE,
  toBase64,
  UPLOAD_TIMEOUT_MS,
  waitlistHref,
} from "./try-dna";

// The public Career DNA preview page's words and checks (NS-540, ADR-0086). Synthetic data only.

const VIEW = {
  archetype: "The Builder",
  dimensions: [
    { name: "Engineering", band: "high" as const },
    { name: "Leadership", band: "not_enough" as const },
  ],
  footer: "Built from one resume, scored by a fixed rubric. Nothing was saved.",
};

describe("the preview page's file check", () => {
  it("takes a PDF or a Word file up to 2 MB", () => {
    expect([
      fileProblem({ name: "resume.PDF", size: 10 }),
      fileProblem({ name: "resume.docx", size: MAX_FILE_BYTES }),
    ]).toEqual([null, null]);
  });

  it("refuses another kind, an empty file and one over 2 MB, each in its own words", () => {
    expect([
      fileProblem({ name: "resume.txt", size: 10 }),
      fileProblem({ name: "resume.pdf", size: 0 }),
      fileProblem({ name: "resume.pdf", size: MAX_FILE_BYTES + 1 }),
    ]).toEqual([
      "Use a PDF or a .docx Word file.",
      "That file is empty.",
      "That file is over 2 MB. Try a smaller copy.",
    ]);
  });
});

describe("the preview page's base64", () => {
  it("encodes bytes exactly as the server decodes them, even past one chunk", () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(Buffer.from(toBase64(bytes), "base64").equals(Buffer.from(bytes))).toBe(true);
  });
});

describe("the preview page's answers", () => {
  it("shows the report the server built, its bands in words", () => {
    const answer = answerOf(200, { view: VIEW });
    expect(answer.ok && reportRows(answer.view)).toEqual([
      { name: "Engineering", band: "High" },
      { name: "Leadership", band: "Not enough evidence yet" },
    ]);
  });

  it("refuses a report with anything more than names and bands", () => {
    expect(answerOf(200, { view: { ...VIEW, quote: "Led the payments team" } })).toEqual({
      ok: false,
      line: "Something went wrong on our side. Nothing was kept.",
    });
  });

  it("words each refusal by its meaning, never its code", () => {
    const lines = [
      answerOf(400, { error: "bad_file" }),
      answerOf(400, { error: "no_consent" }),
      answerOf(413, null),
      answerOf(422, { error: "unreadable" }),
      answerOf(422, { error: "too_long" }),
      answerOf(429, { error: "busy" }),
      answerOf(503, { error: "paused" }),
      answerOf(404, { error: "not_found" }),
      answerOf(404, null),
      answerOf(500, { error: "internal" }),
      answerOf(400, { error: "constructor" }),
      answerOf(null, null),
    ].map((a) => (a.ok ? "shown" : a.line));
    expect(lines).toEqual([
      "Use a PDF or a .docx Word file under 2 MB.",
      "Tick the box first.",
      "Use a PDF or a .docx Word file under 2 MB.",
      "We couldn't read that file. Try a PDF with real text, not a scan.",
      "That resume is too long for a quick look. Try a shorter version.",
      "Many people are trying this right now. Try again in a little while.",
      "The preview is resting for today. Try again tomorrow.",
      "This preview isn't open right now.",
      "This preview isn't open right now.",
      "Something went wrong on our side. Nothing was kept.",
      "Something went wrong on our side. Nothing was kept.",
      REACH_FAILED,
    ]);
  });
});

describe("the waitlist link", () => {
  it("points at the landing site's waitlist, https only", () => {
    expect([
      waitlistHref("https://northstar.example.com"),
      waitlistHref("https://northstar.example.com/#top"),
      waitlistHref("http://northstar.example.com"),
      waitlistHref(null),
    ]).toEqual([
      "https://northstar.example.com/#waitlist",
      "https://northstar.example.com/#waitlist",
      null,
      null,
    ]);
  });
});

describe("the preview page's one request", () => {
  it("sends the file's name and bytes and the ticked box only, with a longer time limit", () => {
    const request = previewRequest("resume.pdf", "JVBERi0=");
    expect([
      request.path,
      request.init.method,
      JSON.parse(String(request.init.body)),
      request.timeoutMs,
    ]).toEqual([
      "/api/try/career-dna",
      "POST",
      { fileName: "resume.pdf", contentBase64: "JVBERi0=", consent: true },
      UPLOAD_TIMEOUT_MS,
    ]);
  });

  it("waits longer than the server's own 60 seconds, and never says a timed-out upload did nothing", () => {
    expect([UPLOAD_TIMEOUT_MS > 60_000, TIMED_OUT_LINE.includes("Nothing was kept")]).toEqual([
      true,
      true,
    ]);
  });
});
