import { describe, expect, it } from "vitest";
import { type Added, addBody, addedView, addFailedWords, askForText } from "./add-job";
import { jobAnchor } from "./jobs";

// "Paste a job link" (NS-323): the server's answer as what the page says next.

const base: Added = {
  status: "saved",
  askWhy: null,
  jobId: "job-1",
  title: "Platform Engineer",
  company: "Globex",
  fit: { score: 88, band: "queue" },
  applied: false,
  prepares: true,
  canPrepare: false,
};

describe("addedView", () => {
  it("names the job, its match and that Northstar will prepare an application", () => {
    expect(addedView(base)).toEqual({
      kind: "saved",
      lines: [
        "Added: Platform Engineer at Globex.",
        "It is a strong match: 88 out of 100.",
        "Northstar will prepare an application soon, within your daily limit. It will wait under Review.",
      ],
      offerPrepare: false,
      jobId: "job-1",
      seeIt: "/jobs?focus=job-1#job-job-1",
    });
  });

  it("offers the prepare button for a strong match while preparing is off", () => {
    const v = addedView({ ...base, prepares: false, canPrepare: true });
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
      seeIt: "/jobs?focus=job-1#job-job-1",
    });
  });

  it("links to exactly the anchor the job's row has, for any id", () => {
    const id = '4f1c"><img src=y>-9';
    const v = addedView({ ...base, jobId: id });
    expect(v.kind === "saved" && v.seeIt).toBe(`/jobs?focus=4f1cimgsrcy-9#${jobAnchor(id)}`);
  });

  it("links to the job's own row in Jobs, from the id's safe characters only (NS-338)", () => {
    const v = addedView({ ...base, jobId: '4f1c"><script>-9' });
    expect(v.kind === "saved" && v.seeIt).toBe("/jobs?focus=4f1cscript-9#job-4f1cscript-9");
  });

  it("explains where to finish a draft before scoring (NS-338)", () => {
    const v = addedView({ ...base, draft: true, fit: null, prepares: false, title: null });
    expect(v.kind === "saved" && v.lines).toEqual([
      "Added: Globex.",
      "Northstar couldn't read its title or company. Open the job to fill in the missing details.",
    ]);
  });

  it("says the match comes later when the job has no score yet", () => {
    const v = addedView({ ...base, fit: null, prepares: false, title: null });
    expect(v.kind === "saved" && v.lines).toEqual([
      "Added: Globex.",
      "Northstar will work out how well it fits soon.",
    ]);
  });

  it("asks for the description, saying why for a sign-in site", () => {
    expect(addedView({ ...base, status: "needs_text", askWhy: "sign_in" })).toEqual({
      kind: "needs_text",
      line: askForText("sign_in"),
    });
    expect(askForText("sign_in")).toMatch(/sign in/);
    expect(askForText("not_opened")).toMatch(/big job sites/);
    expect(askForText("unreadable")).toMatch(/couldn't read that job site/);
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

describe("a job that already has its application", () => {
  it("says so and promises nothing", () => {
    const v = addedView({ ...base, applied: true, prepares: false });
    expect(v.kind === "saved" && [v.lines[2], v.offerPrepare]).toEqual([
      "This job already has an application. See it in Applications.",
      false,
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
