import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// NS-476 (ADR-0076): the extension never loads LinkedIn without the user viewing the page. The
// only LinkedIn reading left is "Save to Northstar" on the tab the user has open, through
// chrome.scripting after the click. This is a tripwire, not a proof: the manifest test pins the
// host permissions, and review catches the rest.
const root = new URL("../", import.meta.url);
function files(dir: URL): { name: string; text: string }[] {
  return readdirSync(dir).flatMap((name) => {
    const url = new URL(name, dir);
    if (statSync(url).isDirectory())
      return name === "node_modules" || name === "dist" ? [] : files(new URL(`${name}/`, dir));
    if (!/\.(?:ts|js|mjs|html|json)$/.test(name) || /\.test\.ts$/.test(name)) return [];
    return [{ name: url.pathname.slice(root.pathname.length), text: readFileSync(url, "utf8") }];
  });
}
const sources = files(root).filter(({ name }) => name !== "src/chrome.d.ts");

// Any way to make the browser load a page: a request, a tab, a window or an offscreen document.
const LOADS =
  /\bfetch\s*\(|XMLHttpRequest|new\s+Request\s*\(|navigator\.sendBeacon|tabs\.(?:create|update)|windows\.create|offscreen\.createDocument|new\s+(?:Web)?Socket\s*\(|EventSource/;
// "linked" catches the host written whole, split ("linked" + "in.com") or encoded by hand.
const NAMES_LINKEDIN = /linked|lnkd/i;

describe("no background LinkedIn fetch", () => {
  it("finds the extension's sources to check", () => {
    expect(sources.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["src/background.ts", "src/popup.ts", "static/manifest.json"]),
    );
  });

  it("no source that can load a page names LinkedIn", () => {
    const offenders = sources
      .filter(({ text }) => LOADS.test(text) && NAMES_LINKEDIN.test(text))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it("no source listens for a connection or a message from a page or another extension", () => {
    const offenders = sources
      .filter(({ text }) => /onConnect|onMessageExternal|onConnectExternal/.test(text))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });
});
