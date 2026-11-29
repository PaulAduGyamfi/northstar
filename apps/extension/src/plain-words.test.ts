import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Plain words in the extension (NS-304, #493): the popup, the options page and every message Paul
// sees make sense to someone who has never seen a terminal. This test reads every visible string
// in src/*.ts (tests left out) and the text of static/*.html, and fails on a banned word. The
// extension can't import from apps/web, so the reader below is a copy of the one in
// apps/web/src/plain-words.test.ts (keep the two the same).

const ROOT = join(import.meta.dirname, "..");

// The web app's list (apps/web/src/plain-words.test.ts), plus words only the extension used.
const BANNED = [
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
  "tokens?",
  "grants?",
  "handoffs?",
  "approvals?",
];
const BANNED_RE = new RegExp(`\\b(${BANNED.join("|")})\\b`, "i");

// An element id the code looks up and never shows: `getElementById("token")` in options.ts, the
// options page's key field (its id matches the storage key, so a stored key still loads).
const CODE_WORDS = new Set(["src/options.ts: token"]);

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

// The text a person sees in a static page: text between tags (styles and scripts left out) and
// the attributes a browser shows or reads aloud.
export function htmlText(html: string): string[] {
  const body = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "");
  const found: string[] = [];
  for (const m of body.matchAll(/>([^<>]+)</g)) found.push(m[1] ?? "");
  for (const m of body.matchAll(/\b(?:placeholder|aria-label|title|alt)="([^"]*)"/g)) {
    found.push(m[1] ?? "");
  }
  return found.map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => /[A-Za-z]/.test(t));
}

// API files whose text the popup shows word for word (NS-305).
const SERVER_FILES = ["capture.ts"];

function shownWords(): string[] {
  const src = readdirSync(join(ROOT, "src"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts"))
    .flatMap((f) =>
      visibleText(readFileSync(join(ROOT, "src", f), "utf8")).map((t) => `src/${f}: ${t}`),
    );
  const pages = readdirSync(join(ROOT, "static"))
    .filter((f) => f.endsWith(".html"))
    .flatMap((f) =>
      htmlText(readFileSync(join(ROOT, "static", f), "utf8")).map((t) => `static/${f}: ${t}`),
    );
  // The server's sentences the popup shows as they are (NS-305: CAPTURE_REASONS).
  const server = SERVER_FILES.flatMap((f) =>
    visibleText(readFileSync(join(ROOT, "..", "api", "src", f), "utf8")).map(
      (t) => `api/src/${f}: ${t}`,
    ),
  );
  return [...src, ...pages, ...server];
}

describe("plain words in the extension (NS-304)", () => {
  it("reads the words a page shows and leaves styles, scripts and code alone", () => {
    expect(
      htmlText(
        '<style>p{color:red}</style><label>Extension key</label><input placeholder="Paste it" /><script src="a.js"></script>',
      ),
    ).toEqual(["Extension key", "Paste it"]);
    expect(visibleText('const m = "Paste the token";').some((t) => BANNED_RE.test(t))).toBe(true);
    expect(visibleText('chrome.storage.local.get(["apiOrigin", "token"]);')).toEqual([]);
  });

  it("keeps the popup, the options page and every message free of engineering words", () => {
    const hits = shownWords().filter((line) => {
      const text = line.slice(line.indexOf(": ") + 2);
      return !CODE_WORDS.has(line) && BANNED_RE.test(text);
    });
    expect(hits).toEqual([]);
  });
});
