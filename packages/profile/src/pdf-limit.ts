import { constants, inflateSync } from "node:zlib";

// A guard against a compression bomb in a stranger's PDF (NS-540, ADR-0086 item 3), like
// zip-limit.ts for a DOCX. pdf.js inflates a stream into a growing buffer outside the V8 heap, so
// the parse worker's heap limit never counts it: a 1 MB PDF reached 2.2 GB of the API process in
// 5 s. Before pdf.js sees the file, each stream is inflated here with zlib's hard output cap, and
// everything a stranger's file could make pdf.js inflate must fit one budget. Plain code.

// Far more than a resume's fonts, page text and small images inflate to.
export const MAX_PDF_INFLATED_BYTES = 32 * 1024 * 1024;
// More streams than any resume has: each is inflated, so countless tiny ones stop too.
const MAX_STREAMS = 2000;
// The most Flate layers on one stream; real files use one.
const MAX_LAYERS = 2;

// The filters a stream may name. Flate is measured here; DCT (JPEG) is only ever decoded to draw
// an image, which reading text never does. Anything else (LZW, ASCII85, run-length, JBIG2, JPX,
// CCITT, Crypt) could expand without being measured, so its file is refused.
const FLATE = new Set(["/FlateDecode"]);
const IMAGE_ONLY = new Set(["/DCTDecode"]);

// Whether every stream in the file inflates, in all, within `limit` bytes, and the file is one
// this can measure: not encrypted, no filter given by reference, no filter but Flate and DCT.
export function pdfWithinLimit(bytes: Uint8Array, limit = MAX_PDF_INFLATED_BYTES): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // latin1 keeps one character per byte, so offsets in the text are offsets in the bytes.
  const text = buf.toString("latin1");
  // An encrypted file's streams can't be measured before pdf.js decrypts them.
  if (/\/Encrypt\b/.test(text)) return false;
  let used = 0;
  let streams = 0;
  // Each `stream` keyword that ends a dictionary, then its end-of-line (PDF 32000 7.3.8.1).
  const keyword = />>\s*stream(\r\n|\n|\r)/g;
  for (let match = keyword.exec(text); match !== null; match = keyword.exec(text)) {
    streams += 1;
    if (streams > MAX_STREAMS) return false;
    const filters = streamFilters(text, match.index);
    if (filters === null) return false;
    const start = match.index + match[0].length;
    // DCT data is never inflated, and unfiltered data is no bigger than the file.
    if (filters.length === 0 || filters.every((f) => IMAGE_ONLY.has(f))) continue;
    if (filters.length > MAX_LAYERS || !filters.every((f) => FLATE.has(f))) return false;
    // From the stream's start to the end of the file: zlib stops at the end of the deflate data,
    // so this measures what any decoder could get from here, whatever `/Length` says.
    let layer: Buffer = buf.subarray(start);
    for (let i = 0; i < filters.length; i++) {
      const out = inflateWithin(layer, limit - used);
      if (out === null) return false;
      used += out.length;
      layer = out;
    }
  }
  return true;
}

// The filter names in the dictionary that ends at `streamAt` (from its object's `obj`), in order;
// [] for none; null when a filter is given by reference or the dictionary can't be found.
function streamFilters(text: string, streamAt: number): string[] | null {
  const objAt = text.lastIndexOf(" obj", streamAt);
  const objAtLine = text.lastIndexOf("\nobj", streamAt);
  const from = Math.max(objAt, objAtLine);
  if (from < 0) return null;
  const dict = text.slice(from, streamAt + 2);
  const filter = /\/Filter\s*(\[[^\]]*\]|\/[^\s/[\]<>()]+|\d+\s+\d+\s+R)/.exec(dict);
  if (filter === null) return [];
  const value = filter[1] ?? "";
  // A filter held in another object can't be read here: refused.
  if (/\bR\b/.test(value)) return null;
  return value.match(/\/[^\s/[\]<>()]+/g) ?? [];
}

// The data inflated with at most `room` bytes of output, or null past that or on broken data.
function inflateWithin(data: Buffer, room: number): Buffer | null {
  if (room <= 0) return null;
  try {
    // maxOutputLength stops inflating at the cap and throws, so a bomb never fills memory.
    // Z_SYNC_FLUSH reads data cut short by the file's end the way a lenient decoder would.
    return inflateSync(data, { maxOutputLength: room, finishFlush: constants.Z_SYNC_FLUSH });
  } catch {
    return null;
  }
}
