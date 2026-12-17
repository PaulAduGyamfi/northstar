import { crc32, deflateRawSync } from "node:zlib";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { inspectDocument, probeDocxLayout } from "./document-readiness.js";
import { zipWithinLimit } from "./zip-limit.js";

// One deflated entry in a plain zip, built with Node's native zlib (NS-485): JSZip's JavaScript
// deflate took seconds on a loaded CI runner to compress the 21 MiB the size check needs. Three
// records: the local file header with the data, the central directory record and the end record.
// Unlike zip-limit.test.ts's builder it writes a real CRC-32, which JSZip checks when it reads.
const nativeDocx = (name: string, data: Buffer) => {
  const body = deflateRawSync(data);
  const file = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(file.length, 28);
  const dir = Buffer.concat([central, file]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(local.length + file.length + body.length, 16);
  return new Uint8Array(Buffer.concat([local, file, body, dir, end]));
};

const docx = async (parts: Record<string, string>) => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(parts)) zip.file(name, text);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
};
describe("document readiness", () => {
  it("reports only content flags and never private metadata values", async () => {
    const bytes = await docx({
      "word/document.xml": "<w:document><w:vanish/></w:document>",
      "word/comments.xml": "Private comment",
      "docProps/core.xml": "Private author",
    });
    const result = await inspectDocument("resume.docx", bytes);
    expect(result).toEqual({ checked: true, comments: true, hiddenText: true, metadata: true });
    expect(JSON.stringify(result)).not.toContain("Private");
  });
  it("distinguishes a scanned unflagged file from an unchecked format or broken archive", async () => {
    expect(
      await inspectDocument("resume.docx", await docx({ "word/document.xml": "<w:document/>" })),
    ).toEqual({ checked: true, comments: false, hiddenText: false, metadata: false });
    expect((await inspectDocument("resume.pdf", new Uint8Array())).checked).toBe(false);
    expect((await inspectDocument("resume.docx", new Uint8Array([1, 2, 3]))).checked).toBe(false);
  });
  it("refuses an oversized expanded archive before reading XML", async () => {
    const bytes = nativeDocx("word/document.xml", Buffer.alloc(21 * 1024 * 1024, "x"));
    expect((await inspectDocument("resume.docx", bytes)).checked).toBe(false);
    // The same archive passes the guard under a limit above its 21 MiB: only the size refused it.
    expect(zipWithinLimit(bytes, 22 * 1024 * 1024)).toBe(true);
  });
  it("reads the same hand-built archive when it is small, so the size is what refused it", async () => {
    const small = nativeDocx("word/document.xml", Buffer.from("<w:document/>"));
    expect((await inspectDocument("resume.docx", small)).checked).toBe(true);
  });
});

it("reports a usable tool and treats missing, timeout and unexpected output as unavailable", async () => {
  expect(await probeDocxLayout(async () => "LibreOffice 24.2")).toBe(true);
  expect(await probeDocxLayout(async () => "other tool")).toBe(false);
  for (const message of ["ENOENT", "timeout"])
    expect(
      await probeDocxLayout(async () => {
        throw new Error(message);
      }),
    ).toBe(false);
});
