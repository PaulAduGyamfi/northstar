import { execFile } from "node:child_process";
import { promisify } from "node:util";
import JSZip from "jszip";
import { zipWithinLimit } from "./zip-limit.js";

export type DocumentInspection = {
  checked: boolean;
  comments: boolean;
  hiddenText: boolean;
  metadata: boolean;
};
const unchecked: DocumentInspection = {
  checked: false,
  comments: false,
  hiddenText: false,
  metadata: false,
};
// Flags only: never return document properties, comments, names or source text.
export async function inspectDocument(
  name: string,
  bytes: Uint8Array,
): Promise<DocumentInspection> {
  if (!name.toLowerCase().endsWith(".docx")) return unchecked;
  if (!zipWithinLimit(bytes)) return unchecked;
  try {
    const zip = await JSZip.loadAsync(bytes);
    if (!zip.file("word/document.xml")) return unchecked;
    const xml = await Promise.all(
      Object.values(zip.files)
        .filter((f) => !f.dir && /^word\/.*\.xml$/.test(f.name))
        .map((f) => f.async("string")),
    );
    return {
      checked: true,
      comments: Object.keys(zip.files).some((name) => /^word\/comments.*\.xml$/.test(name)),
      hiddenText: xml.some((text) => /<(?:\w+:)?(?:vanish|webHidden)\b/.test(text)),
      metadata: Object.keys(zip.files).some((name) => /^docProps\/.*\.xml$/.test(name)),
    };
  } catch {
    return unchecked;
  }
}
export async function probeDocxLayout(run: () => Promise<string>): Promise<boolean> {
  try {
    return /LibreOffice/i.test(await run());
  } catch {
    return false;
  }
}
let cached: { at: number; available: boolean } | undefined;
export async function docxLayoutAvailable(): Promise<boolean> {
  if (cached && Date.now() - cached.at < 60_000) return cached.available;
  const available = await probeDocxLayout(
    async () =>
      (await promisify(execFile)("soffice", ["--version"], { timeout: 3000, maxBuffer: 4096 }))
        .stdout,
  );
  cached = { at: Date.now(), available };
  return available;
}
