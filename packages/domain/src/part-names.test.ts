import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { feedLine } from "./feed.js";
import {
  inSentence,
  isPluralPart,
  PARTS,
  partName,
  ROUTES,
  SITES,
  siteName,
} from "./part-names.js";

// Plain names for Northstar's parts (NS-308). The lists of known codes live in packages/db and
// packages/prompts, which this package can't import, so their source is read as text.

const REPO = join(import.meta.dirname, "..", "..", "..");
const read = (...path: string[]) => readFileSync(join(REPO, ...path), "utf8");

// The quoted names inside one `export const NAME = [...]` array in packages/db's schema.
function arrayIn(source: string, constName: string): string[] {
  const body = new RegExp(`export const ${constName} = \\[([^\\]]*)\\]`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] ?? "");
}

describe("partName covers every known part (NS-308)", () => {
  it("names every fixed kill switch in SUBSYSTEM_PATTERN", () => {
    const pattern = /SUBSYSTEM_PATTERN =\s*"\^\(([a-z_|]+)\|\(/.exec(
      read("packages", "db", "src", "resilience-schema.ts"),
    )?.[1];
    const fixed = (pattern ?? "").split("|");
    expect([fixed.length > 0, fixed.filter((code) => !(code in PARTS))]).toEqual([true, []]);
  });

  it("names every job site a watch or a job can have", () => {
    const schema = read("packages", "db", "src", "schema.ts");
    const sites = [...arrayIn(schema, "ATS_KINDS"), ...arrayIn(schema, "WATCH_KINDS")];
    expect([sites.length >= 8, sites.filter((code) => !(code in SITES))]).toEqual([true, []]);
  });

  it("names every model route, from its prompt folder, plus the embedding route", () => {
    const routes = [...readdirSync(join(REPO, "packages", "prompts", "prompts")), "job-embed"];
    expect(routes.filter((route) => !(route in ROUTES))).toEqual([]);
  });

  it("names every breaker's dependency", () => {
    const named = ["anthropic", "anthropic-preview", "openai", "gmail", "calendar", "push"].map(
      partName,
    );
    expect(named).toEqual([
      "AI help (Claude)",
      "AI help for the public preview (Claude)",
      "Spotting duplicate jobs",
      "Your Gmail",
      "Your Google Calendar",
      "Notifications",
    ]);
  });

  it("names each kind of code by its site or route", () => {
    expect([
      partName("source:lever"),
      partName("adapter:greenhouse"),
      partName("ats:smartrecruiters"),
      partName("agent:mail-classify"),
      partName("board:ashby:9f1c2b7e-0000-4000-8000-000000000001"),
    ]).toEqual([
      "New jobs from Lever",
      "Applying on Greenhouse",
      "SmartRecruiters application pages",
      "Sorting your email",
      "A job board on Ashby",
    ]);
  });
});

describe("partName's fallbacks (NS-308)", () => {
  it("says a part of Northstar for a code it doesn't know, never the code", () => {
    expect([partName("something_new"), partName("toString"), partName("constructor")]).toEqual([
      "A part of Northstar",
      "A part of Northstar",
      "A part of Northstar",
    ]);
  });

  it("says a job site, and AI help, for a site or route it doesn't know", () => {
    expect([
      siteName("brand_new_ats"),
      partName("source:brand_new_ats"),
      partName("agent:x"),
    ]).toEqual(["a job site", "New jobs from a job site", "AI help"]);
  });
});

describe("inSentence (NS-308)", () => {
  it("lowercases a name's first word inside a sentence, unless it is a proper name", () => {
    expect(
      ["Sending applications", "Your Gmail", "Gmail drafts", "AI help (Claude)", "Lever"].map(
        inSentence,
      ),
    ).toEqual(["sending applications", "your Gmail", "Gmail drafts", "AI help (Claude)", "Lever"]);
  });
});

describe("feed lines name a watched list in everyday words (NS-308, NS-328 slice 4j)", () => {
  it("says a company's job list, never the site's software, and a job list for the two other watches", () => {
    const watched = (ats: string) =>
      feedLine({ type: "source.watched", actor: "user", reason: "", payload: { ats } });
    expect(["smartrecruiters", "hn_hiring", "feed", "nope"].map(watched)).toEqual([
      "You started watching a company's job list",
      "You started watching a job list",
      "You started watching a job list",
      "You started watching a company's job list",
    ]);
  });
});

describe("isPluralPart (NS-309)", () => {
  it("marks exactly the parts whose name is plural, among every known code", () => {
    const codes = [
      ...Object.keys(PARTS),
      ...Object.keys(SITES).flatMap((s) => [`source:${s}`, `adapter:${s}`, `ats:${s}`]),
      ...Object.keys(ROUTES).map((r) => `agent:${r}`),
      "board:greenhouse:1",
      "something_new",
    ];
    const plural = codes.filter(isPluralPart).map(partName);
    expect(plural).toEqual([
      "Notifications",
      "Saved passwords",
      "Gmail drafts",
      "Gmail labels",
      ...Object.values(SITES).flatMap((site) => [
        `New jobs from ${site}`,
        `${site[0]?.toUpperCase()}${site.slice(1)} application pages`,
      ]),
    ]);
  });
});
