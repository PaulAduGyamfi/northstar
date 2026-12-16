import { describe, expect, it } from "vitest";
import { nextApplyEntry, sameApplyEntry } from "./generic-entry.js";

const job = "https://careers.example.com/postings/42";
const apply = `${job}/apply`;
const credentials = new URL(apply);
credentials.username = "user";

describe("read-only application navigation", () => {
  it("pins the complete posting URL through the first hop and each subsequent request", () => {
    expect(sameApplyEntry(job, `${job}/`)).toBe(true);
    expect(sameApplyEntry(`${job}#apply`, job, true)).toBe(true);
    expect(sameApplyEntry(`${job}#apply`, job)).toBe(false);
    expect(sameApplyEntry(`${job}?job=42`, `${job}?job=43`)).toBe(false);
    expect(nextApplyEntry("bad", ["bad"])).toBeNull();
  });
  it.each([apply, `${job}/application/`, `${job}#application`, `${job}?apply=true`])(
    "follows one destination even when a header and footer both link to %s",
    (url) => {
      expect(nextApplyEntry(job, [url, url])).toBe(url);
    },
  );
  it("retains the posting identity on the second hop", () => {
    expect(nextApplyEntry(apply, [`${apply}/manual`])).toBe(`${apply}/manual`);
    expect(nextApplyEntry(`${job}?jobId=42`, [`${apply}?jobId=42`])).toBe(`${apply}?jobId=42`);
  });
  it.each([
    ["https://other.example.com/postings/42/apply"],
    ["https://careers.example.com/postings/43/apply"],
    [credentials.href],
    ["https://careers.example.com:7443/postings/42/apply"],
    [`${apply}?jobId=other`],
    [`${apply}#other-tenant`],
    [`${job}/submit`],
    [`${job}/sign-up`],
    ["javascript:void(0)"],
    [job],
    [apply, `${job}/application`],
    [null],
    Array<string>(17).fill(apply),
  ])("does not guess a destination from %j", (...values) => {
    expect(nextApplyEntry(job, values)).toBeNull();
  });
});
