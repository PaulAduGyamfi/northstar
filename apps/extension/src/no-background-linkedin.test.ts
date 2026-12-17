import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// NS-476 (ADR-0076): the extension never loads LinkedIn without the user viewing the page. The
// only LinkedIn reading left is "Save to Northstar" on the tab the user has open, through
// chrome.scripting after the click. So no source may name a LinkedIn URL next to a fetch, and the
// service worker takes no connection from a page.
const dir = new URL("./", import.meta.url);
const sources = readdirSync(dir)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "chrome.d.ts")
  .map((name) => ({ name, text: readFileSync(new URL(name, dir), "utf8") }));

describe("no background LinkedIn fetch", () => {
  it("no source that calls fetch names LinkedIn", () => {
    const offenders = sources
      .filter(({ text }) => /\bfetch\s*\(/.test(text) && /linkedin\\?\.com/i.test(text))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it("the service worker accepts no connection from a page", () => {
    const worker = sources.find(({ name }) => name === "background.ts")?.text ?? "";
    expect(worker).not.toMatch(/onConnect/);
  });
});
