import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { letterLine, REASON_CODES } from "./dead-letters";
import { sentencesOf, tooHard } from "./readability";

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
  "handoffs?",
  "tiers?",
  // NS-328: the page is "Applications" on screen.
  "pipelines?",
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
// with separators ("application_package", "source:greenhouse", "agent:mail-classify"), or a
// whole command shown so it can be copied ("pnpm start", NS-297's setup steps). A sentence that
// mentions a command is still text.
const CODE_LINE = /z\.(enum|literal)\(/;
const CODE_BEFORE =
  /(===|!==|\bcase|\bkind:|\[|data-[\w-]+=|className=|\bhref=|\bkey=|\bname=|\bhtmlFor=|\bid=|\btype=|\brole=|aria-[\w-]+=|\bmethod:|"content-type":)\s*$/;
const CODE_AFTER = /^\s*(===|!==|\]|:\s)/;
const CODE_SHAPE =
  /^(\/|https?:|mailto:|#|pnpm\s)|^[\w.:*/-]*[_:./*][\w.:*/-]*$|^[a-z][\w-]*-[\w-]+$/;

// The text a person could see: every string literal that isn't a code shape, every template's
// text, and JSX text between tags, split around {expressions}.
export function visibleText(source: string): string[] {
  const code = stripComments(source)
    .split("\n")
    .filter((line) => !/^\s*(import|export \* from|\} from)\b/.test(line))
    .join("\n");
  const found: string[] = [];
  // Templates first, then blanked out (newlines kept), so a quote inside one (`company's`) can't
  // start a string in the line scan below.
  const blanked = code.replace(/`([^`]*)`/g, (whole, body: string) => {
    for (const part of body.split(/\$\{[^}]*\}/)) {
      if (/[A-Za-z]/.test(part) && !CODE_SHAPE.test(part.trim())) found.push(part);
    }
    return whole.replace(/[^\n]/g, " ");
  });
  const lines = blanked.split("\n");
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
  // JSX text sits between a tag's ">" and the next "<"; an arrow's "=>" and code are not text.
  // A ">" inside a double-quoted string ("<your resume file>") ends no tag: an odd number of
  // double quotes before it on its line.
  for (const m of code.matchAll(/(?<![=-])>([^<>]*)</g)) {
    const at = m.index ?? 0;
    const lineStart = code.lastIndexOf("\n", at) + 1;
    if ((code.slice(lineStart, at).match(/"/g) ?? []).length % 2 === 1) continue;
    // A generic's ">" ends no tag either (NS-300): its "<" sits right after a name (Array<Row>,
    // useState<Body>) and code follows it (a new line or a code character). A tag glued to a word
    // ("Board<strong>the worker") is followed by text, and a closing tag ("</") is never generic.
    const opener = code.lastIndexOf("<", at);
    const generic =
      opener > 0 &&
      code[opener + 1] !== "/" &&
      /[\w$.]/.test(code[opener - 1] ?? "") &&
      /^[ \t]*(\n|[(;,)>={[|&?:.]|$)/.test(m[1] ?? "");
    if (generic) continue;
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
    // An apostrophe inside a template is text, not the start of a string; a whole command to copy
    // is code, but a sentence naming one is text.
    expect(visibleText("const t = `the company's jobs page`;")).toEqual([
      "the company's jobs page",
    ]);
    expect(visibleText('const c = "pnpm start";')).toEqual([]);
    expect(visibleText(`const c = ['go "<a file>"', 'go "<b>"'];`)).toEqual([]);
    expect(visibleText("<p>Don't stop the worker</p>").some((t) => BANNED_RE.test(t))).toBe(true);
    // A generic's ">" (Array<Row>) ends no tag (NS-300): the code after it isn't text, but JSX
    // after a generic still is.
    expect(visibleText("type Rows = Array<Row>\nexport default worker\n<p>Hi</p>")).toEqual(["Hi"]);
    expect(
      visibleText("const r = useState<Row>(x)\n<p>The worker</p>").some((t) => BANNED_RE.test(t)),
    ).toBe(true);
    // A tag glued to a word is still a tag: the text after it is read.
    expect(
      visibleText("<p>Board<strong>the worker</strong></p>").some((t) => BANNED_RE.test(t)),
    ).toBe(true);
    expect(visibleText("<p>Hello<br />the worker</p>").some((t) => BANNED_RE.test(t))).toBe(true);
    // A closing tag's "<" can follow a word ("Board</strong>"): the text after it is still read.
    expect(
      visibleText("<p><strong>Board</strong> the worker</p>").some((t) => BANNED_RE.test(t)),
    ).toBe(true);
    expect(visibleText('const l = "start it with pnpm start";')).toEqual([
      "start it with pnpm start",
    ]);
  });

  it("keeps every page and its words free of engineering terms", () => {
    const hits: string[] = [];
    for (const file of [...filesUnder(join(ROOT, "app")), ...filesUnder(join(ROOT, "src"))]) {
      for (const text of visibleText(readFileSync(file, "utf8"))) {
        // Occupational titles are user vocabulary, not infrastructure jargon (NS-451).
        if (relative(ROOT, file) === "src/preference-suggestions.ts" && text === "Social Worker")
          continue;
        if (BANNED_RE.test(text)) hits.push(`${relative(ROOT, file)}: ${text}`);
      }
    }
    expect(hits).toEqual([]);
  });

  // NS-305: the feed lines and health reasons the API sends are shown word for word, so their
  // source in packages/domain is held to the same words. There a whole string that is one
  // lowercase word (a payload field such as "tenant", a kind such as "worker") is code, not text.
  it("keeps the feed lines and health reasons the pages show free of engineering terms", () => {
    const hits: string[] = [];
    for (const file of SHOWN_FROM_DOMAIN) {
      const path = join(ROOT, "..", "..", "packages", "domain", "src", file);
      for (const text of visibleText(readFileSync(path, "utf8"))) {
        if (!/^[a-z_]+$/.test(text) && BANNED_RE.test(text)) hits.push(`${file}: ${text}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

// NS-328 (#574): so simple a 13-year-old and an 80-year-old can use it. Every sentence a person
// can see reads easily (readability.ts), nothing on a screen is monospace, and no raw date or time
// is written into a page.
describe("simple for everyone", () => {
  const pageFiles = () => [...filesUnder(join(ROOT, "app")), ...filesUnder(join(ROOT, "src"))];

  it("keeps every sentence on a page short and in everyday words", () => {
    const hits: string[] = [];
    for (const file of pageFiles()) {
      for (const text of visibleText(readFileSync(file, "utf8"))) {
        for (const sentence of sentencesOf(text)) {
          const why = tooHard(sentence);
          if (why !== null) hits.push(`${relative(ROOT, file)}: [${why}] ${sentence}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("keeps the feed lines and health reasons the pages show short and in everyday words", () => {
    const hits: string[] = [];
    for (const file of SHOWN_FROM_DOMAIN) {
      const path = join(ROOT, "..", "..", "packages", "domain", "src", file);
      for (const text of visibleText(readFileSync(path, "utf8"))) {
        if (/^[a-z_]+$/.test(text)) continue;
        for (const sentence of sentencesOf(text)) {
          const why = tooHard(sentence);
          if (why !== null) hits.push(`${file}: [${why}] ${sentence}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("keeps each stuck item's line short and everyday once its reason is put into it", () => {
    const hits = REASON_CODES.flatMap((reasonCode) =>
      sentencesOf(
        letterLine({
          deadLetterId: "x",
          kind: "mail.classify",
          reasonCode,
          attempts: 3,
          deadAt: "",
        }).why,
      ).flatMap((s) => (tooHard(s) === null ? [] : [`${reasonCode}: ${s}`])),
    );
    expect(hits).toEqual([]);
  });

  it("uses no monospace font on any screen, and shows code-like elements in the body's font", () => {
    const css = readFileSync(join(ROOT, "app", "globals.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    expect([
      /monospace|font-mono|Space Mono/i.test(css),
      /code,\s*kbd,\s*pre,\s*samp\s*\{\s*font-family:\s*inherit;/.test(css),
    ]).toEqual([false, true]);
  });

  it("writes no raw date or time into a page", () => {
    const iso = /\b\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?\b/;
    const hits: string[] = [];
    for (const file of pageFiles()) {
      const source = readFileSync(file, "utf8");
      for (const text of visibleText(source))
        if (iso.test(text)) hits.push(`${relative(ROOT, file)}: ${text}`);
      // A date turned straight into its ISO text inside JSX would show "2026-12-02T15:00:00.000Z".
      if (/\{[^{}]*\.toISOString\(\)[^{}]*\}/.test(source) && file.endsWith(".tsx")) {
        hits.push(`${relative(ROOT, file)}: toISOString() in a page`);
      }
    }
    expect(hits).toEqual([]);
  });
});

// packages/domain files whose text the web app shows as the API sends it (NS-305).
const SHOWN_FROM_DOMAIN = ["feed.ts", "health.ts", "part-names.ts"];
