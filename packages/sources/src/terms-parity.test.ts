import { describe, expect, it } from "vitest";
import { termsFor } from "./terms.js";

// The extension (NS-329) refuses to read a list page on a prohibited site with its own copy of
// PROHIBITED (`listPageAllowed` in apps/extension/src/cards.ts): it is compiled by tsc alone and
// can't import this package. This test loads that copy by path and checks the two agree on every
// site below, so a site added here and not there fails. Turbo hashes only this package for it, so
// after changing the extension's list run it with --force (CI always does).
const EXTENSION_CARDS = new URL("../../../apps/extension/src/cards.ts", import.meta.url).href;

// Each prohibited pattern's own hosts (a subdomain, a country site, a trailing dot), and allowed
// ones next to them.
const SITES = [
  "https://www.linkedin.com/jobs/search",
  "https://linkedin.com./jobs",
  "https://lnkd.in/abc",
  "https://uk.indeed.com/jobs",
  "https://www.indeed.co.uk/jobs",
  "https://www.glassdoor.ca/Job/index.htm",
  "https://www.ycombinator.com/jobs",
  "https://account.ycombinator.com/jobs",
  "https://news.ycombinator.com/item?id=1",
  "https://www.workatastartup.com/jobs",
  "https://boards.greenhouse.io/example/jobs/1",
  "https://list.example.com/jobs",
  "https://linkedin.com.example.com/jobs",
];

describe("the extension's prohibited list sites", () => {
  it("agree with termsFor on every site", async () => {
    const { listPageAllowed } = (await import(/* @vite-ignore */ EXTENSION_CARDS)) as {
      listPageAllowed: (url: string) => boolean;
    };
    expect(SITES.map((url) => [url, listPageAllowed(url)])).toEqual(
      SITES.map((url) => [url, termsFor(url).terms !== "prohibited"]),
    );
  });
});
