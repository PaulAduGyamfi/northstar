import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { getDocumentProxy } from "unpdf";
import { MAX_PDF_PAGES, scanNeeded } from "./text.js";

type Failure = "protected" | "damaged" | "limit" | "missing" | "failed";
type ScanResult =
  | { kind: Failure | "digital" }
  | { kind: "mixed" | "scan"; text: string; sha256: string };
type ReadPage = (pdf: Uint8Array, page: number, deadline: number) => Promise<string>;
const MAX_OCR_PAGES = 4;
const MAX_TEXT = 40000;
let reading = false;

// Never put a file name, a page or OCR text in process arguments or diagnostics.
// No shell or temporary files. Refuse OCR where hard resource limits are unavailable.
function run(
  tool: "pdftoppm" | "tesseract",
  args: string[],
  bytes: Uint8Array,
  deadline: number,
  maxBuffer: number,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reject("limit");
      return;
    }
    const child = execFile(
      "prlimit",
      ["--as=536870912", "--cpu=8", "--", tool, ...args],
      {
        encoding: "buffer",
        timeout: Math.min(remaining, 10000),
        killSignal: "SIGKILL",
        maxBuffer,
        env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: "1", LANG: "C" },
      },
      (error, out) => {
        if (error) {
          reject(
            error.code === "ENOENT" || error.code === 127
              ? "missing"
              : error.killed
                ? "limit"
                : "failed",
          );
          return;
        }
        resolve(out);
      },
    );
    child.stdin?.on("error", () => reject("failed"));
    child.stdin?.end(bytes);
  });
}

async function localPage(bytes: Uint8Array, page: number, deadline: number) {
  const raster = await run(
    "pdftoppm",
    ["-f", String(page), "-singlefile", "-scale-to", "2000", "-gray", "-"],
    bytes,
    deadline,
    4100000,
  );
  const text = await run("tesseract", ["stdin", "stdout", "-l", "eng"], raster, deadline, 100000);
  return text.toString("utf8").trim();
}

// Do not silently import a footer as the whole page. An image with a short
// text overlay still needs review. A blank page alone supplies no evidence.
export async function scanResume(
  bytes: Uint8Array,
  read: ReadPage = localPage,
): Promise<ScanResult> {
  if (bytes.length > 5 * 1024 * 1024 || reading) return { kind: "limit" };
  reading = true;
  const deadline = Date.now() + 25000;
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(Uint8Array.from(bytes));
    if (!pdf.numPages) return { kind: "damaged" };
    if (pdf.numPages > MAX_PDF_PAGES) return { kind: "limit" };
    const pages: string[] = [];
    const pending: number[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const items = (await page.getTextContent()).items;
      const plain = items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
        .join("")
        .trim();
      pages.push(plain);
      if (await scanNeeded(pdf, n, plain)) pending.push(n);
      if (Date.now() >= deadline || pending.length > MAX_OCR_PAGES) return { kind: "limit" };
    }
    if (!pending.length) return { kind: "digital" };
    for (const n of pending) {
      let text: string;
      try {
        text = (await read(bytes, n, deadline)).trim();
      } catch (error) {
        return { kind: error === "missing" || error === "limit" ? error : "failed" };
      }
      if (!text || Date.now() > deadline) return { kind: "failed" };
      pages[n - 1] = text;
    }
    const text = pages.join("\n\n");
    if (text.length > MAX_TEXT) return { kind: "limit" };
    if (text.trim().length < 40) return { kind: "failed" };
    return {
      kind: pending.length === pages.length ? "scan" : "mixed",
      text,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch (error) {
    return {
      kind: error instanceof Error && error.name === "PasswordException" ? "protected" : "damaged",
    };
  } finally {
    reading = false;
    await pdf?.cleanup().catch(() => undefined);
  }
}
