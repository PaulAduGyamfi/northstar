import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import fontkit from "@pdf-lib/fontkit";
import type { PDFDocument, PDFFont } from "pdf-lib";

// The resume's fonts (NS-424): Noto Sans, OFL-1.1, from @fontsource/noto-sans 5.3.0 (see
// fonts/README.md), embedded as subsets so a name or line outside Helvetica's WinAnsi set
// ("Łukasz") prints as written. Two files a weight: Latin and extended Latin, each holding only
// its own range, so a line is drawn in runs, each in the first file that has its characters.

const FILES = {
  regular: ["noto-sans-latin-400-normal.woff", "noto-sans-latin-ext-400-normal.woff"],
  bold: ["noto-sans-latin-700-normal.woff", "noto-sans-latin-ext-700-normal.woff"],
} as const;

// The fonts folder, from src/tailor or dist/tailor alike.
const FONT_DIR = new URL("../../fonts/", import.meta.url);

// Read once per process, with each file's code points: the files never change while it runs.
type Loaded = { bytes: Uint8Array; has: ReadonlySet<number> };
let loaded: Promise<Record<keyof typeof FILES, Loaded[]>> | undefined;
function fontFiles() {
  loaded ??= (async () => {
    const load = (names: readonly string[]) =>
      Promise.all(
        names.map(async (name) => {
          const bytes = woffToSfnt(await readFile(new URL(name, FONT_DIR)));
          return { bytes, has: new Set(fontkit.create(bytes).characterSet) };
        }),
      );
    return { regular: await load(FILES.regular), bold: await load(FILES.bold) };
  })();
  return loaded;
}

// A WOFF 1.0 file as the plain font it wraps (the WOFF spec, section 4): each table inflated once
// here, so no render pays to decompress it again. A file that isn't WOFF is returned as it is.
export function woffToSfnt(woff: Uint8Array): Uint8Array {
  const view = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (view.getUint32(0) !== 0x774f4646) return woff;
  const flavor = view.getUint32(4);
  const count = view.getUint16(12);
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 44 + i * 20;
    const offset = view.getUint32(at + 4);
    const compLength = view.getUint32(at + 8);
    const origLength = view.getUint32(at + 12);
    const raw = woff.subarray(offset, offset + compLength);
    return {
      tag: view.getUint32(at),
      checksum: view.getUint32(at + 16),
      data: compLength < origLength ? new Uint8Array(inflateSync(raw)) : raw,
    };
  });
  const pad = (n: number) => (n + 3) & ~3;
  let size = 12 + count * 16;
  for (const t of tables) size += pad(t.data.length);
  const out = new Uint8Array(size);
  const head = new DataView(out.buffer);
  let entry = 1;
  while (entry * 2 <= count) entry *= 2;
  head.setUint32(0, flavor);
  head.setUint16(4, count);
  head.setUint16(6, entry * 16);
  head.setUint16(8, Math.log2(entry));
  head.setUint16(10, count * 16 - entry * 16);
  let offset = 12 + count * 16;
  for (const [i, t] of tables.entries()) {
    const at = 12 + i * 16;
    head.setUint32(at, t.tag);
    head.setUint32(at + 4, t.checksum);
    head.setUint32(at + 8, offset);
    head.setUint32(at + 12, t.data.length);
    out.set(t.data, offset);
    offset += pad(t.data.length);
  }
  return out;
}

// One weight's fonts, first match wins, each with the code points it can draw.
export type Face = { font: PDFFont; has: ReadonlySet<number> }[];
export type FontSet = { regular: Face; bold: Face };

// Embeds only the files `text` needs (the first of each weight always), since each embedded font
// costs time on every render and the page fit renders several times.
export async function embedResumeFonts(doc: PDFDocument, text: string): Promise<FontSet> {
  doc.registerFontkit(fontkit);
  const files = await fontFiles();
  const codes = new Set([...text].map((ch) => ch.codePointAt(0) ?? 0));
  const face = async (list: Loaded[]): Promise<Face> => {
    const out: Face = [];
    for (const [index, file] of list.entries()) {
      const needed =
        index === 0 ||
        [...codes].some((c) => file.has.has(c) && !list.slice(0, index).some((f) => f.has.has(c)));
      if (!needed) continue;
      out.push({ font: await doc.embedFont(file.bytes, { subset: true }), has: file.has });
    }
    return out;
  };
  return { regular: await face(files.regular), bold: await face(files.bold) };
}

// A line split into runs, each in the first font that has its characters. A character no font
// has is drawn as "?" in the first font and counted as lost, so the page is refused (slice 1).
export type Run = { font: PDFFont; text: string };
export function runs(face: Face, text: string): { runs: Run[]; lost: number } {
  const first = face[0];
  if (first === undefined) throw new Error("no fonts");
  const out: Run[] = [];
  let lost = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const found = face.find((f) => f.has.has(code));
    if (found === undefined) lost += 1;
    const font = found?.font ?? first.font;
    const glyph = found === undefined ? "?" : ch;
    const last = out[out.length - 1];
    if (last !== undefined && last.font === font) last.text += glyph;
    else out.push({ font, text: glyph });
  }
  return { runs: out, lost };
}

// A character's advance at size 1, per font, cached: shaping a string through fontkit for every
// measurement made the page fit seconds slow. A PDF draws each glyph at its own advance with no
// kerning, so the sum of advances is the drawn width.
const advances = new WeakMap<PDFFont, Map<string, number>>();
function advance(font: PDFFont, ch: string): number {
  let known = advances.get(font);
  if (known === undefined) {
    known = new Map();
    advances.set(font, known);
  }
  let width = known.get(ch);
  if (width === undefined) {
    width = font.widthOfTextAtSize(ch, 1);
    known.set(ch, width);
  }
  return width;
}

// A line's width at a size: the sum of its characters' advances, each in its run's font.
export function widthOf(face: Face, text: string, size: number): number {
  let width = 0;
  for (const run of runs(face, text).runs) {
    for (const ch of run.text) width += advance(run.font, ch);
  }
  return width * size;
}
