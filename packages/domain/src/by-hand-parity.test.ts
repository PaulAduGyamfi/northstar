import { describe, expect, it } from "vitest";
import { byHandSite } from "./by-hand-site.js";

// The extension keeps its own copy of `byHandSite` (apps/extension/src/by-hand.ts), because it
// can't import this package (no bundler). The popup uses it to send a pasted code to the by-hand
// read (NS-402, ADR-0048), so the two must agree on every URL. This test loads that copy by path
// and compares them; it reads source only, with no browser or network. Change both together.

const EXTENSION_BY_HAND = new URL("../../../apps/extension/src/by-hand.ts", import.meta.url).href;
const loadExtension = async () =>
  (
    (await import(/* @vite-ignore */ EXTENSION_BY_HAND)) as {
      byHandSite: (url: string) => string | null;
    }
  ).byHandSite;

// A URL carrying a user name and password, built at run time (written out, it reads as an email
// address to the personal-data check).
function withCredentials(raw: string): string {
  const url = new URL(raw);
  url.username = "user";
  url.password = "pw";
  return url.href;
}

const URLS = [
  "https://www.google.com/about/careers/applications/jobs/results/1-engineer/",
  "https://google.com/about/careers/applications/apply/1",
  "https://www.google.com/about/careers/applications",
  "https://www.google.com/about/careers/applicationsx",
  "https://www.google.com/search?q=jobs",
  "https://careers.google.com/jobs/1",
  "https://careers.google.com./jobs/1",
  "https://CAREERS.GOOGLE.COM/jobs/1",
  "https://apply.deloitte.com/careers/JobDetail/1",
  "https://apply.deloitte.com:8443/careers/1",
  "http://apply.deloitte.com/careers/1",
  withCredentials("https://apply.deloitte.com/careers/1"),
  "https://evilgoogle.com/about/careers/applications/1",
  "https://google.com.example.com/about/careers/applications/1",
  "https://apply.deloitte.com.example.com/x",
  "https://jobs.apple.com/en-us/details/200000001/backend-engineer",
  "https://JOBS.APPLE.COM./en-us/details/1",
  "https://jobs.apple.com:8443/en-us/details/1",
  "http://jobs.apple.com/en-us/details/1",
  "https://www.apple.com/careers/",
  "https://jobs.apple.com.example.com/en-us/details/1",
  "https://boards.greenhouse.io/example/jobs/123",
  "not a url",
];

describe("the extension's byHandSite", () => {
  it("agrees with packages/domain on every listed URL", async () => {
    const extension = await loadExtension();
    expect(URLS.map(extension)).toEqual(URLS.map(byHandSite));
  });
});
