import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import mammoth from "mammoth";
import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { type PositionedText, pageText } from "./pdf-layout.js";
import { pdfWithinLimit } from "./pdf-limit.js";
import { zipWithinLimit } from "./zip-limit.js";

const MAX_BYTES = 10 * 1024 * 1024;
// The most pages read from a PDF.
export const MAX_PDF_PAGES = 20;

export const RESUME_EXTENSIONS = [".txt", ".md", ".docx", ".pdf"] as const;

// Reads a resume file as plain text (CPG-001): .txt and .md as UTF-8, .docx with mammoth, .pdf
// with unpdf (pdf.js). Errors name the file only, never its contents.
export async function fileToText(path: string): Promise<string> {
  const name = basename(path);
  const ext = extname(path).toLowerCase();
  if (!isResumeExtension(ext)) {
    throw new Error(`${name}: only .txt, .md, .docx and .pdf resumes are supported`);
  }
  // The full path, so running from the wrong folder is obvious (it names a location, not contents).
  const info = await stat(path).catch(() => null);
  if (!info) throw new Error(`${name}: not found at ${path}`);
  // A resume is a few hundred KB; a size cap before parsing keeps a zip bomb or a huge PDF from
  // exhausting memory in mammoth or pdf.js.
  if (info.size > MAX_BYTES) throw new Error(`${name}: larger than 10 MB`);
  return resumeBytesToText(name, new Uint8Array(await readFile(path)));
}

// The same reading from bytes already in memory (NS-299: a file uploaded in the app), so the CLI
// and the app read a resume the same way. The caller checks the size first; this refuses anything
// over the CLI's cap too. Errors name the file only, never its contents.
export async function resumeBytesToText(fileName: string, bytes: Uint8Array): Promise<string> {
  const name = basename(fileName);
  const ext = extname(name).toLowerCase();
  if (!isResumeExtension(ext)) {
    throw new Error(`${name}: only .txt, .md, .docx and .pdf resumes are supported`);
  }
  if (bytes.byteLength > MAX_BYTES) throw new Error(`${name}: larger than 10 MB`);
  let text: string;
  if (ext === ".txt" || ext === ".md") {
    // ignoreBOM keeps a leading byte-order mark, as readFile(…, "utf8") does, so the text and its
    // hash match what the CLI read before (an unchanged resume stays unchanged).
    text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  } else if (ext === ".docx") {
    // A zip bomb stops here, before mammoth inflates anything (zip-limit.ts).
    if (!zipWithinLimit(bytes)) throw new Error(`${name}: could not read the DOCX`);
    try {
      // mammoth reads a Node Buffer; a view over the same bytes, no copy.
      const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      text = (await mammoth.extractRawText({ buffer })).value;
    } catch {
      throw new Error(`${name}: could not read the DOCX`);
    }
  } else {
    try {
      text = await pdfToText(bytes, true);
    } catch {
      throw new Error(`${name}: could not read the PDF`);
    }
  }
  if (text.trim() === "") throw new Error(`${name}: no text found`);
  return text;
}

function isResumeExtension(ext: string): ext is (typeof RESUME_EXTENSIONS)[number] {
  return (RESUME_EXTENSIONS as readonly string[]).includes(ext);
}

// A PDF's text, the way the resume import reads it: one string per page, pages joined by a blank
// line. The pre-send check (TLR-004) reads rendered resumes back through this same function, so
// it sees what an import would.
export async function pdfToText(bytes: Uint8Array, requireAllPages = false): Promise<string> {
  return (await readPdf(bytes, requireAllPages)).text;
}

// How a stranger's PDF is read (NS-540, ADR-0086 item 3), while Paul's keeps pdf.js's defaults:
// - fewer pages;
// - every stream measured first (pdf-limit.ts), since pdf.js inflates outside the V8 heap;
// - `useWasm: false`: ADR-0086 asks for `isEvalSupported: false`, but this pdf.js has no eval path
//   and no such option (preview-text.test.ts pins that); its successor compiles a PDF's own
//   PostScript functions to WebAssembly, so that is turned off and its plain-JS fallback runs;
// - logging silent.
export type UntrustedPdf = { maxPages: number };

// The text and the page count. With `untrusted`, its page limit and pdf.js settings apply.
export async function readPdf(
  bytes: Uint8Array,
  requireAllPages = false,
  untrusted?: UntrustedPdf,
): Promise<{ text: string; pages: number }> {
  // The same cap fileToText puts on files, so bytes from anywhere can't exhaust pdf.js.
  if (bytes.byteLength > MAX_BYTES) throw new Error("PDF larger than 10 MB");
  const maxPages = untrusted?.maxPages ?? MAX_PDF_PAGES;
  if (untrusted && !pdfWithinLimit(bytes)) throw new Error("PDF streams expand too far");
  // A copy: pdf.js detaches the buffer it is given, which would leave the caller's bytes empty
  // (the rendered resume NS-146 stores after scoring it).
  const pdf = await getDocumentProxy(
    bytes.slice(),
    untrusted ? { useWasm: false, verbosity: 0 } : undefined,
  );
  // pdf.js runs on the caller's one event loop with no time limit: a crafted file with thousands
  // of pages would hold the API (NS-299). No resume is anywhere near this long.
  if (pdf.numPages > maxPages) throw new Error(`PDF has more than ${maxPages} pages`);
  const { text: pages } = await extractText(pdf, { mergePages: false });
  // A two-column page reads one column at a time (NS-134); any other page keeps extractText's
  // reading byte for byte, so imports of single-column PDFs don't change. That reads each page
  // twice, which is cheap at resume size.

  const read: string[] = [];
  for (const [index, plain] of pages.entries()) {
    if (requireAllPages && (await scanNeeded(pdf, index + 1, plain)))
      throw Error("Check scanned pages in Settings");
    read.push((await columnText(pdf, index + 1)) ?? plain);
  }
  return { text: read.join("\n\n"), pages: pdf.numPages };
}

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

// The page's text read column by column when it has two columns (pdf-layout.ts), else null.
async function columnText(pdf: PdfDocument, pageNumber: number): Promise<string | null> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const items: PositionedText[] = [];
  for (const item of content.items) {
    // Marked-content markers carry no text; text items carry their position in `transform`.
    if (!("str" in item)) continue;
    items.push({ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width });
  }
  return pageText(items, page.getViewport({ scale: 1 }).width);
}

// Short digital text can be a complete page. Only a blank text layer or
// sparse text alongside an image needs the separate scan review.
export async function scanNeeded(pdf: PdfDocument, n: number, text: string) {
  if (!text.trim()) return true;
  if (text.replace(/\s/g, "").length >= 40) return false;
  const { OPS } = await getResolvedPDFJS();
  const images = new Set<number>([
    OPS.paintImageXObject,
    OPS.paintInlineImageXObject,
    OPS.paintImageXObjectRepeat,
  ]);
  return (await (await pdf.getPage(n)).getOperatorList()).fnArray.some((op) => images.has(op));
}
