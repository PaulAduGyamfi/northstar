import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";
import JSZip from "jszip";
import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef } from "pdf-lib";
import { getDocumentProxy } from "unpdf";
import { resumeBytesToText } from "../text.js";
import { zipWithinLimit } from "../zip-limit.js";
import type { MasterResume, TailoredResume } from "./types.js";

export type Original = { format: "pdf" | "docx"; bytes: Uint8Array };
type Edit = { before: string; after: string };
const requireMatch = (ok: boolean) => {
  if (!ok) throw new Error("Cannot verify resume layout");
};
const plain = (s: string) => s.trim().replace(/^[•▪◦*-]\s+/u, "");
const unique = (text: string, part: string) =>
  text.includes(part) && text.indexOf(part) === text.lastIndexOf(part);

// Only an existing, uniquely cited experience line may change. Never insert a new
// section, move a role, or use a summary as replacement text for a bullet.
function replacements(master: MasterResume, resume: TailoredResume, text: string): Edit[] {
  const edits: Edit[] = [];
  for (const section of resume.sections)
    for (const line of section.lines) {
      const atom = master.atoms.find((a) => a.id === line.atomIds[0]);
      if (!atom || atom.roleId !== section.roleId || line.atomIds.length !== 1)
        throw new Error("Ambiguous resume line");
      const before = plain(atom.sourceQuote),
        after = plain(line.text);
      if (before === after) continue;
      requireMatch(
        before.length >= 10 &&
          after.length > 0 &&
          unique(text, before) &&
          !edits.some((e) => e.before === before),
      );
      edits.push({ before, after });
    }
  return edits;
}

async function geometry(bytes: Uint8Array) {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  try {
    requireMatch(doc.numPages <= 20);
    const spans = [];
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n);
      pages.push([p.view, p.rotate, p.userUnit]);
      const content = await p.getTextContent();
      for (const t of content.items) {
        if (!("str" in t) || !t.str.trim()) continue;
        const style = content.styles[t.fontName];
        spans.push({
          str: t.str,
          width: t.width,
          position: JSON.stringify([n, t.transform, t.height, t.dir, t.hasEOL, style]),
        });
      }
    }
    return { pages: JSON.stringify(pages), spans };
  } finally {
    await doc.cleanup();
  }
}

// Check every line, including surrounding content. A substitution must fit
// inside its old horizontal extent. A new wrap or shifted baseline fails.
async function verify(a: Uint8Array, b: Uint8Array, edits: Edit[]) {
  const old = await geometry(a),
    next = await geometry(b);
  requireMatch(old.pages === next.pages && old.spans.length === next.spans.length);
  const seen = new Set<Edit>();
  for (const [i, span] of old.spans.entries()) {
    const now = next.spans[i];
    if (!now || span.position !== now.position) throw new Error("Shifted resume");
    if (span.str === now.str) {
      requireMatch(Math.abs(span.width - now.width) < 0.05);
      continue;
    }
    const edit = edits.find((e) => plain(span.str) === e.before);
    if (!edit || seen.has(edit)) throw new Error("Unexpected text change");
    requireMatch(
      span.str.replace(edit.before, () => edit.after) === now.str && now.width <= span.width + 0.05,
    );
    seen.add(edit);
  }
  requireMatch(seen.size === edits.length);
}

async function editPdf(bytes: Uint8Array, edits: Edit[]) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  requireMatch(!doc.catalog.has(PDFName.of("AcroForm")));
  const seen = new Set<Edit>();
  for (const p of doc.getPages()) {
    const raw = p.node.get(PDFName.of("Contents"));
    const obj = doc.context.lookup(raw);
    const refs = obj instanceof PDFArray ? obj.asArray() : [raw];
    for (const ref of refs) {
      if (!(ref instanceof PDFRef)) continue;
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;
      const filter = stream.dict.get(PDFName.of("Filter"))?.toString();
      if (filter && filter !== "/FlateDecode") continue;
      const data = stream.getContents();
      const source = Buffer.from(
        filter ? inflateSync(data, { maxOutputLength: 8 * 1024 * 1024 }) : data,
      ).toString("latin1");
      // Only simple single-string text operators. Complex encodings, split runs
      // and signed documents are left untouched.
      if (/\bBI\b/.test(source)) continue;
      const changed = source.replace(
        /^(\s*)(<([\da-fA-F]+)>|\(([^()\\]*)\))(\s+Tj\s*)$/gm,
        (all, lead, _token, hex, literal, end) => {
          const value = hex ? Buffer.from(hex, "hex").toString("latin1") : literal;
          const edit = edits.find((e) => e.before === value);
          if (!edit) return all;
          requireMatch(!seen.has(edit) && /^[ -~]+$/.test(edit.after));
          seen.add(edit);
          return `${lead}<${Buffer.from(edit.after, "ascii").toString("hex")}>${end}`;
        },
      );
      if (changed !== source) {
        requireMatch(
          stream.dict.keys().every((key) => ["/Filter", "/Length"].includes(key.toString())),
        );
        doc.context.assign(ref, doc.context.flateStream(Buffer.from(changed, "latin1")));
      }
    }
  }
  requireMatch(seen.size === edits.length);
  const result = await doc.save({ updateFieldAppearances: false });
  await verify(bytes, result, edits);
  return result;
}

// Word layout depends on installed fonts. Compare local renders with the same
// renderer and profile. Never use the temporary PDFs as application attachments.
async function editDocx(bytes: Uint8Array, edits: Edit[]) {
  requireMatch(zipWithinLimit(bytes));
  const zip = await JSZip.loadAsync(bytes);
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    requireMatch(!/vbaProject|_xmlsignatures|embeddings|activeX/i.test(entry.name));
    if (/\.(xml|rels)$/i.test(entry.name)) {
      const xml = await entry.async("string");
      requireMatch(!/<!DOCTYPE|<!ENTITY|macroEnabled|instrText|fldSimple|altChunk/i.test(xml));
      if (entry.name.endsWith(".rels")) requireMatch(!/TargetMode\s*=\s*["']External/i.test(xml));
    }
  }
  let xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("Missing document");
  const escapeXml = (s: string) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  for (const edit of edits) {
    const old = escapeXml(edit.before);
    requireMatch(unique(xml, old));
    let replaced = false;
    xml = xml.replace(/(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g, (all, open, value, close) => {
      if (plain(value) !== old) return all;
      replaced = true;
      return open + value.replace(old, () => escapeXml(edit.after)) + close;
    });
    requireMatch(replaced);
  }
  zip.file("word/document.xml", xml);
  const result = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  requireMatch(zipWithinLimit(result));
  const dir = await mkdtemp(join(tmpdir(), "northstar-layout-"));
  try {
    await writeFile(join(dir, "before.docx"), bytes);
    await writeFile(join(dir, "after.docx"), result);
    await promisify(execFile)(
      "soffice",
      [
        `-env:UserInstallation=${pathToFileURL(join(dir, "profile")).href}`,
        "--headless",
        "--norestore",
        "--convert-to",
        "pdf",
        "--outdir",
        dir,
        join(dir, "before.docx"),
        join(dir, "after.docx"),
      ],
      { timeout: 20000, maxBuffer: 65536 },
    );
    await verify(
      await readFile(join(dir, "before.pdf")),
      await readFile(join(dir, "after.pdf")),
      edits,
    );
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function preserveLayout(
  original: Original,
  master: MasterResume,
  resume: TailoredResume,
) {
  const { bytes, format } = original;
  const name = `resume.${format}`;
  const text = await resumeBytesToText(name, bytes);
  const fallback = { bytes, text, expected: text, edits: [] as Edit[] };
  try {
    const edits = replacements(master, resume, text);
    if (!edits.length) return fallback;
    const candidate = format === "pdf" ? await editPdf(bytes, edits) : await editDocx(bytes, edits);
    requireMatch(candidate.byteLength <= 5 * 1024 * 1024);
    const actual = await resumeBytesToText(name, candidate);
    const expected = edits.reduce((s, e) => s.replace(e.before, () => e.after), text);
    requireMatch(expected === actual);
    return { bytes: candidate, text: actual, expected, edits };
  } catch {
    return fallback;
  }
}
