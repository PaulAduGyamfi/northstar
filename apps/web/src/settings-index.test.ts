import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { visibleText } from "./plain-words.test";
import { SETTINGS_GROUPS } from "./settings-index";

// The Settings index (NS-303): every Settings page listed once, in task order, each with its own
// line.

const pages = SETTINGS_GROUPS.flatMap((g) => g.pages);
const settingsDir = join(import.meta.dirname, "..", "app", "settings");

describe("SETTINGS_GROUPS (NS-303)", () => {
  it("lists every page under app/settings exactly once", () => {
    const onDisk = readdirSync(settingsDir)
      .filter((name) => statSync(join(settingsDir, name)).isDirectory())
      .map((name) => `/settings/${name}`)
      .sort();
    expect(pages.map((p) => p.href).sort()).toEqual(onDisk);
  });

  it("groups settings in task order with account access last", () => {
    expect(SETTINGS_GROUPS.map((g) => g.heading)).toEqual([
      "Profile & documents",
      "Job preferences",
      "Application answers",
      "Automation",
      "Connections",
      "Notifications & display",
      "Security",
    ]);
  });

  it("gives each page its own one-line reason", () => {
    const lines = pages.map((p) => p.line);
    expect([new Set(lines).size, lines.every((l) => l.length > 0 && !l.includes("\n"))]).toEqual([
      pages.length,
      true,
    ]);
  });
});

// Every word a person can see on a page, from its own files (the plain-words test's reader, so
// comments, keys and code shapes are left out; importing it also runs its two tests here).
function shown(files: string[]): string[] {
  return files.flatMap((f) =>
    visibleText(readFileSync(join(import.meta.dirname, "..", f), "utf8")),
  );
}

describe("words on the reworded Settings pages (NS-303)", () => {
  it("never says tenant, consent, ATS or employer account on Job site accounts", () => {
    const text = shown([
      "app/settings/accounts/page.tsx",
      "app/settings/accounts/consent-policy-form.tsx",
      "app/settings/accounts/notice-text.tsx",
      "app/settings/accounts/mark-mine-form.tsx",
      "src/accounts.ts",
    ]);
    expect(text.filter((s) => /\btenants?\b|\bconsent|\bATS\b|employer account/i.test(s))).toEqual(
      [],
    );
  });

  it("never says tier, IANA, default or set here on Fresh-job alerts", () => {
    // The API's own codes ("tier1", "default") are values the page compares against, never text
    // it shows, so whole strings equal to them are left out.
    const text = shown([
      "app/settings/search/page.tsx",
      "app/settings/search/alert-setting-form.tsx",
      "src/search-settings.ts",
    ]).filter((s) => s !== "tier1" && s !== "default");
    expect(text.filter((s) => /\btier|\bIANA\b|\bdefault\b|set here/i.test(s))).toEqual([]);
  });
});
