import { describe, expect, it } from "vitest";
import { type Added, addBody, addedView, addFailedWords, askForText } from "./add-job";

// "Paste a job link" (NS-323): the server's answer as what the page says next.

const base: Added = {
  status: "saved",
  signIn: false,
  jobId: "job-1",
  title: "Platform Engineer",
  company: "Globex",
  fit: { score: 88, band: "queue" },
  prepares: true,
};

describe("addedView", () => {
  it("names the job, its match and that Northstar will prepare an application", () => {
    expect(addedView(base)).toEqual({
      kind: "saved",
      lines: [
        "Added: Platform Engineer at Globex.",
        "It is a strong match: 88 out of 100.",
        "Northstar will prepare an application. It will wait under To approve.",
      ],
      offerPrepare: false,
      jobId: "job-1",
    });
  });

  it("offers the prepare button for a strong match while preparing is off", () => {
    const v = addedView({ ...base, prepares: false });
    expect(v.kind === "saved" && [v.lines.length, v.offerPrepare]).toEqual([2, true]);
  });

  it("says a job already added was already added, with no button below a strong match", () => {
    const v = addedView({
      ...base,
      status: "already_saved",
      prepares: false,
      fit: { score: 61, band: "suggest" },
    });
    expect(v).toEqual({
      kind: "saved",
      lines: [
        "You already added Platform Engineer at Globex.",
        "It is a fair match: 61 out of 100.",
      ],
      offerPrepare: false,
      jobId: "job-1",
    });
  });

  it("says the match comes later when the job has no score yet", () => {
    const v = addedView({ ...base, fit: null, prepares: false, title: null });
    expect(v.kind === "saved" && v.lines).toEqual([
      "Added: Globex.",
      "Northstar will work out how well it fits soon.",
    ]);
  });

  it("asks for the description, saying why for a sign-in site", () => {
    expect(addedView({ ...base, status: "needs_text", signIn: true })).toEqual({
      kind: "needs_text",
      line: askForText(true),
    });
    expect(askForText(true)).toMatch(/sign in/);
    expect(askForText(false)).toMatch(/big job sites/);
  });

  it("says what happened and what to do for each problem", () => {
    expect(
      (["not_a_job", "bad_link", "failed"] as const).map((status) =>
        addedView({ ...base, status }),
      ),
    ).toEqual([
      {
        kind: "problem",
        line: "That doesn't look like a job. Check that you copied the whole job description.",
      },
      {
        kind: "problem",
        line: "That isn't a web link. Copy the address from the job's page, then try again.",
      },
      { kind: "problem", line: "Northstar couldn't add the job. Try again in a minute." },
    ]);
  });
});

describe("addFailedWords and addBody", () => {
  it("words a refusal by its status", () => {
    expect([401, 503, 400, 500].map(addFailedWords)).toEqual([
      "You are signed out. Sign in, then try again.",
      "Northstar's AI help is paused right now. Try again later.",
      "Northstar couldn't use that. Check the link, then try again.",
      "Northstar couldn't add the job. Try again in a minute.",
    ]);
  });

  it("sends the description only once Paul pasted one", () => {
    expect(addBody(" https://example.com/j ", "  ")).toBe('{"url":"https://example.com/j"}');
    expect(addBody("https://example.com/j", " Role ")).toBe(
      '{"url":"https://example.com/j","text":"Role"}',
    );
  });
});
