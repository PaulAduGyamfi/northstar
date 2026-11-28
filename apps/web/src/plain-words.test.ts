import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Plain words (NS-292 slice 4, #493 and #494): Northstar is made for someone who has never seen a
// terminal, so no text a person can see on a page uses an engineering word they'd have to ask
// about. This test reads every string and every piece of JSX text in the web app (comments, import
// paths, keys and class names left out) and fails on any banned word.

const ROOT = join(import.meta.dirname, "..");

// The words Paul listed (#493, #494), whole words, any case. "dead letter" and "kill switch" are
// also caught joined ("dead-letter") because they appear that way in copy.
export const BANNED = [
  "package",
  "payload",
  "gate",
  "kill[ -]?switch(es)?",
  "breakers?",
  "dead[ -]?letters?",
  "subsystems?",
  "workers?",
  "temporal",
  "atoms?",
  "canonical",
  "tenants?",
  "ATS",
  "idempotency",
  "migrations?",
  "API",
  "pool",
  "env",
  "pnpm",
];
const BANNED_RE = new RegExp(`\\b(${BANNED.join("|")})\\b`, "i");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : filesUnder(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$/.test(name) ? [path] : [];
  });
}

// Remove comments (line, block and JSX ones) so a word a reader never sees can't fail the test.
function stripComments(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

// The text a person could see: string literals that read like words (a space or a capital letter,
// never a path, key, URL or class list), and JSX text between tags.
export function visibleText(source: string): string[] {
  const code = stripComments(source)
    .split("\n")
    .filter((line) => !/^\s*(import|export \* from|\} from)\b/.test(line))
    .join("\n");
  const found: string[] = [];
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`\n]*)`/g)) {
    const text = m[1] ?? m[2] ?? m[3] ?? "";
    if (!/\s/.test(text.trim()) && !/^[A-Z]/.test(text)) continue;
    if (/^(\/|https?:|[a-z-]+:|[\w-]+=)/.test(text)) continue;
    if (/className|^[a-z][\w-]*( [a-z][\w-]*)*$/.test(text) && !/ /.test(text)) continue;
    found.push(text.replace(/\$\{[^}]*\}/g, " "));
  }
  // JSX text sits between a tag's ">" and the next "<"; an arrow's "=>" and code are not text.
  for (const m of code.matchAll(/(?<![=-])>([^<>{}]*[A-Za-z][^<>{}]*)</g)) {
    const text = m[1] ?? "";
    if (!/;|=>|\bconst\b|\)\s*$/.test(text)) found.push(text);
  }
  return found.map((t) => t.trim()).filter((t) => t !== "");
}

describe("plain words", () => {
  it("finds the banned words in visible text and leaves code alone", () => {
    expect(visibleText("<p>The API is down</p>")).toContain("The API is down");
    expect(visibleText('const k = "application_package";')).toEqual([]);
    expect(visibleText('// the Gate decides\nimport x from "./gate";')).toEqual([]);
    expect(BANNED_RE.test("Pause the kill switch")).toBe(true);
    expect(BANNED_RE.test("navigate to stats")).toBe(false);
    expect(visibleText("xs.map((s) => [s.api, s]);\nconst a = new Set<string>();")).toEqual([]);
  });

  it("keeps every page and its words free of engineering terms", () => {
    const hits: string[] = [];
    for (const file of [...filesUnder(join(ROOT, "app")), ...filesUnder(join(ROOT, "src"))]) {
      for (const text of visibleText(readFileSync(file, "utf8"))) {
        if (BANNED_RE.test(text)) hits.push(`${relative(ROOT, file)}: ${text}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
