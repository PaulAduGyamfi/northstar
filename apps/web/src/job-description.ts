// Structured, XSS-safe job description formatting (plain text only, never HTML).
// Turns the API's flat lines into headings, bullet/numbered lists, and paragraphs with inline
// emphasis so real postings from Greenhouse, Lever, Ashby, Workday and pasted text read cleanly.

export type TextSegment = { text: string; strong?: boolean };

export type DescriptionBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; segments: TextSegment[] }
  | { kind: "bullets"; items: TextSegment[][] }
  | { kind: "numbered"; start?: number; items: TextSegment[][] };

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201D",
  ldquo: "\u201C",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  bull: "\u2022",
  middot: "\u00B7",
};

const ENTITY_RE = /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g;

function decodeSafeEntities(text: string): string {
  return text.replace(ENTITY_RE, (whole, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      // Only decode printable non-control characters (skip bidi controls and surrogates).
      if (
        !Number.isFinite(code) ||
        code < 0x20 ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0xd800 && code <= 0xdfff) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069) ||
        code > 0x10ffff
      ) {
        return whole;
      }
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const DIVIDER_RE = /^[-*_=\u2013\u2014\s]{3,}$/;
const MD_HEADING_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const BOLD_LINE_RE = /^(?:\*\*([^*]{2,90})\*\*|__([^_]{2,90})__)[:\s]*$/;
const BULLET_RE = /^(?:[-*·‣⁃–—]\s+|[•▪◦✓✔]\s*)(.+)$/;
const NUMBERED_RE = /^(\d{1,2})[.)]\s+(.+)$/;

const KNOWN_HEADING_RE =
  /^(about(\s+(us|the\s+(role|team|job|company|opportunity)|this\s+(role|position)))?|the\s+(role|team|opportunity|position|company)|role\s+overview|position\s+overview|job\s+(overview|summary|description)|overview|summary|what\s+you('ll|\s+will)?\s+(do|build|own|bring|work\s+on|need)|what\s+we('re|\s+are)?\s+(looking\s+for|building|offer)|who\s+you\s+are|your\s+(impact|role|responsibilities|background)|key\s+responsibilities|responsibilities|requirements|required\s+(skills|experience|qualifications)|(minimum|basic|preferred)\s+(qualifications|requirements|skills)|education(\s+(and|&)\s+experience)?|skills\s+(and|&)\s+experience|key\s+duties|qualifications|nice\s+to\s+haves?|bonus\s+points|benefits(\s*(&|and)\s*perks)?|perks(\s*(&|and)\s*benefits)?|compensation(\s*(&|and)\s*benefits)?|pay\s*(&|and)\s*benefits|salary|why\s+(join|work\s+with)\s+us|our\s+(mission|values|culture|team)|how\s+we\s+work|how\s+to\s+apply|work\s+schedule|interview\s+process|hiring\s+process|equal\s+opportunity(\s+employer)?|diversity(\s*(&|and)\s*inclusion)?)$/i;

function normalizeLine(raw: string): string {
  // Decode up to twice for double-escaped postings (e.g. Greenhouse `&amp;rsquo;`).
  const decoded = decodeSafeEntities(decodeSafeEntities(raw));
  return decoded
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripWrappingBold(text: string): string {
  const m = text.match(/^(?:\*\*([^*]+)\*\*|__([^_]+)__)$/);
  return (m?.[1] ?? m?.[2] ?? text).trim();
}

function isHeadingLine(line: string): string | null {
  const md = line.match(MD_HEADING_RE);
  if (md?.[1]) return stripWrappingBold(md[1]).replace(/:\s*$/, "");

  const boldOnly = line.match(BOLD_LINE_RE);
  const boldText = (boldOnly?.[1] ?? boldOnly?.[2] ?? "").trim();
  if (boldText.length >= 2 && boldText.length <= 80 && !/[.!?]$/.test(boldText)) {
    return boldText.replace(/:\s*$/, "");
  }

  if (line.length < 2 || line.length > 72) return null;
  if (/[.,;!?]$/.test(line)) return null;

  // Trailing colon heading ("What you'll do:", "Requirements:") with short word count.
  if (line.endsWith(":")) {
    const inner = line.slice(0, -1).trim();
    const words = inner.split(/\s+/);
    if (inner.length >= 2 && words.length <= 9 && !inner.includes(": ")) {
      return inner;
    }
  }

  // Normalize only for comparison. Keep smart punctuation in the displayed heading.
  if (KNOWN_HEADING_RE.test(line.replace(/[’‘]/g, "'"))) return line;

  // Short ALL-CAPS section heading (e.g. "REQUIREMENTS", "WHAT YOU WILL DO").
  if (
    line.length >= 4 &&
    line.length <= 55 &&
    /[A-Z]{3}/.test(line) &&
    line === line.toUpperCase() &&
    /^[A-Z0-9\s&/'-]+$/.test(line)
  ) {
    return line;
  }

  return null;
}

// Parses balanced `**bold**` / `__bold__` spans and short leading `Label: value` prefixes into
// React-renderable text segments (never HTML).
export function parseInlineSegments(line: string): TextSegment[] {
  const out: TextSegment[] = [];
  const boldRe = /(\*\*([^*\n]{1,200})\*\*|__([^_\n]{1,200})__)/g;
  let last = 0;
  let matchedBold = false;
  for (const m of line.matchAll(boldRe)) {
    matchedBold = true;
    const at = m.index ?? 0;
    if (at > last) out.push({ text: line.slice(last, at) });
    const inner = m[2] ?? m[3] ?? "";
    if (inner.length > 0) out.push({ text: inner, strong: true });
    last = at + m[0].length;
  }
  if (matchedBold) {
    if (last < line.length) out.push({ text: line.slice(last) });
    return out;
  }

  // Emphasize short key-value prefixes like "Location: Remote" or "Compensation: $180,000".
  const kv = line.match(/^([A-Za-z][A-Za-z0-9\s&/'-]{1,28}:)\s+(.+)$/);
  if (kv?.[1] && kv[2] && kv[1].split(/\s+/).length <= 4) {
    return [{ text: `${kv[1]} `, strong: true }, { text: kv[2] }];
  }

  return [{ text: line }];
}

// Some feeds flatten section breaks. Only split familiar headings at a sentence
// boundary, never facts like "Pay: $24 per hour" or times like "9:30".
const INLINE_SECTION =
  /(^|[.!?] )((?:key )?responsibilities|(?:minimum |required |preferred |basic )?(?:qualifications|requirements)|what you(?:['’]ll| will) (?:do|bring|need)|what we(?:['’]re| are) looking for|about the (?:job|role|team)|benefits|how to apply): */gi;

function postingLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const normalized = normalizeLine(raw);
    // In "1. Responsibilities: …" the period belongs to the list marker.
    const text = NUMBERED_RE.test(normalized)
      ? normalized
      : normalized.replace(INLINE_SECTION, "$1\n$2:\n");
    for (const part of text.split("\n")) {
      const line = part.trim();
      if (!line || DIVIDER_RE.test(line)) continue;
      // A single bullet in the middle can separate location and work mode.
      const items = line.split("•");
      if (items.length < 3) {
        out.push(line);
        continue;
      }
      for (const [i, item] of items.entries()) {
        if (item.trim()) out.push(i === 0 ? item.trim() : `- ${item.trim()}`);
      }
    }
  }
  return out;
}

export function parseJobDescription(lines: readonly string[]): DescriptionBlock[] {
  const expanded = postingLines(lines);
  const blocks: DescriptionBlock[] = [];

  for (const line of expanded) {
    const bullet = line.match(BULLET_RE);
    if (bullet?.[1]) {
      const item = parseInlineSegments(bullet[1].trim());
      const prev = blocks.at(-1);
      if (prev?.kind === "bullets") prev.items.push(item);
      else blocks.push({ kind: "bullets", items: [item] });
      continue;
    }

    const numbered = line.match(NUMBERED_RE);
    if (numbered?.[2]) {
      const item = parseInlineSegments(numbered[2].trim());
      const prev = blocks.at(-1);
      const n = Number(numbered[1]);
      if (prev?.kind === "numbered" && (prev.start ?? 1) + prev.items.length === n) {
        prev.items.push(item);
      } else {
        blocks.push({ kind: "numbered", ...(n === 1 ? {} : { start: n }), items: [item] });
      }
      continue;
    }

    const heading = isHeadingLine(line);
    if (heading !== null) {
      // The page already supplies this title above the employer's text.
      if (blocks.length === 0 && /^about the job$/i.test(heading)) continue;
      blocks.push({ kind: "heading", text: heading });
      continue;
    }

    blocks.push({ kind: "paragraph", segments: parseInlineSegments(line) });
  }

  return blocks;
}
