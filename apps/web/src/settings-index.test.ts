import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_GROUPS } from "./settings-index";

// The Settings index (NS-303): every Settings page listed once, in two groups, each with its own
// line.

const pages = SETTINGS_GROUPS.flatMap((g) => g.pages);
const settingsDir = join(__dirname, "..", "app", "settings");

describe("SETTINGS_GROUPS (NS-303)", () => {
  it("lists every page under app/settings exactly once", () => {
    const onDisk = readdirSync(settingsDir)
      .filter((name) => statSync(join(settingsDir, name)).isDirectory())
      .map((name) => `/settings/${name}`)
      .sort();
    expect(pages.map((p) => p.href).sort()).toEqual(onDisk);
  });

  it("puts your own details first, then how Northstar works", () => {
    expect(SETTINGS_GROUPS.map((g) => g.heading)).toEqual(["Your details", "How Northstar works"]);
  });

  it("gives each page its own one-line reason", () => {
    const lines = pages.map((p) => p.line);
    expect([new Set(lines).size, lines.every((l) => l.length > 0 && !l.includes("\n"))]).toEqual([
      pages.length,
      true,
    ]);
  });
});
