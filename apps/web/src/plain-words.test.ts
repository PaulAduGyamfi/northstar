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
  "packages?",
  "payloads?",
  "gates?",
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

// Code shapes a string literal can have that a person never reads: a comparison or switch case
// (`kind === "worker"`), a schema enum or literal, an object key, a path, URL, class list or code
// with separators ("application_package", "source:greenhouse", "agent:mail-classify").
const CODE_LINE = /z\.(enum|literal)\(/;
const CODE_BEFORE =
  /(===|!==|\bcase|\bkind:|\[|data-[\w-]+=|className=|\bhref=|\bkey=|\bname=|\bhtmlFor=|\bid=|\btype=|\brole=|aria-[\w-]+=|\bmethod:|"content-type":)\s*$/;
const CODE_AFTER = /^\s*(===|!==|\]|:\s)/;
const CODE_SHAPE = /^(\/|https?:|mailto:|#)|^[\w.:*/-]*[_:./*][\w.:*/-]*$|^[a-z][\w-]*-[\w-]+$/;

// The text a person could see: every string literal that isn't a code shape, every template's
// text, and JSX text between tags, split around {expressions}.
export function visibleText(source: string): string[] {
  const code = stripComments(source)
    .split("\n")
    .filter((line) => !/^\s*(import|export \* from|\} from)\b/.test(line))
    .join("\n");
  const found: string[] = [];
  const lines = code.split("\n");
  lines.forEach((line) => {
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) {
      const text = m[1] ?? m[2] ?? "";
      if (!/[A-Za-z]/.test(text) || CODE_SHAPE.test(text)) continue;
      const before = line.slice(0, m.index);
      const after = line.slice((m.index ?? 0) + m[0].length);
      if (CODE_LINE.test(line) || CODE_BEFORE.test(before) || CODE_AFTER.test(after)) continue;
      found.push(text);
    }
  });
  for (const m of code.matchAll(/`([^`]*)`/g)) {
    for (const part of (m[1] ?? "").split(/\$\{[^}]*\}/)) {
      if (/[A-Za-z]/.test(part) && !CODE_SHAPE.test(part.trim())) found.push(part);
    }
  }
  // JSX text sits between a tag's ">" and the next "<"; an arrow's "=>" and code are not text.
  for (const m of code.matchAll(/(?<![=-])>([^<>]*)</g)) {
    for (const part of (m[1] ?? "").split(/\{[^{}]*\}/)) {
      if (/[A-Za-z]/.test(part) && !/;|=>|\bconst\b|\breturn\b|[{}()]\s*$|^\s*[{}()]/.test(part)) {
        found.push(part);
      }
    }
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
    // Text beside an expression, a single word, a template over two lines, a "word:" string.
    expect(visibleText("<p>The API is {x}</p>").some((t) => BANNED_RE.test(t))).toBe(true);
    expect(visibleText("<p>{n} packages waiting</p>").some((t) => BANNED_RE.test(t))).toBe(true);
    expect(
      visibleText('const w = n === 1 ? "atom" : "atoms";').some((t) => BANNED_RE.test(t)),
    ).toBe(true);
    expect(visibleText("const t = `One\nworker`;").some((t) => BANNED_RE.test(t))).toBe(true);
    expect(visibleText('setError("The worker stopped.");').some((t) => BANNED_RE.test(t))).toBe(
      true,
    );
    expect(
      visibleText('const r = "retry: the worker failed";').some((t) => BANNED_RE.test(t)),
    ).toBe(true);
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
