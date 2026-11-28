import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { resumeBytesToText } from "./text.js";
import { MAX_DOCX_EXPANDED_BYTES, zipWithinLimit } from "./zip-limit.js";

// The zip-bomb guard (NS-299), on hand-built zips and the real sample DOCX.
type Entry = { name: string; data: Buffer; method?: 0 | 8; claimedSize?: number };

// How a crafted zip lies about itself: the end record's counts and directory size, and a gap
// between the directory and the end record.
type Lies = { count?: number; dirSize?: number; gap?: number };

// A minimal zip: local headers with their data, then the central directory and its end record.
function zip(entries: Entry[], lies: Lies = {}): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.claimedSize ?? e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.claimedSize ?? e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(lies.count ?? entries.length, 8);
  end.writeUInt16LE(lies.count ?? entries.length, 10);
  end.writeUInt32LE(lies.dirSize ?? dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, dir, Buffer.alloc(lies.gap ?? 0), end]));
}

const sampleDocx = () =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL("./test/fixtures/sample.docx", import.meta.url))),
  );

describe("zipWithinLimit", () => {
  it("passes a real resume DOCX", () => {
    expect(zipWithinLimit(sampleDocx())).toBe(true);
  });

  it("passes a zip whose entries expand to exactly the limit", () => {
    const bytes = zip([{ name: "a", data: Buffer.alloc(1000, 0x41) }]);
    expect(zipWithinLimit(bytes, 1000)).toBe(true);
  });

  it("stops a zip bomb: a small file whose entry expands past the limit", () => {
    const bytes = zip([
      { name: "word/document.xml", data: Buffer.alloc(MAX_DOCX_EXPANDED_BYTES + 1) },
    ]);
    // Tens of kilobytes on the wire.
    expect(bytes.byteLength).toBeLessThan(100_000);
    expect(zipWithinLimit(bytes)).toBe(false);
  });

  it("checks the size each entry really expands to, not the size the zip claims", () => {
    const bytes = zip([{ name: "a", data: Buffer.alloc(5000), claimedSize: 10 }]);
    expect(zipWithinLimit(bytes, 1000)).toBe(false);
  });

  it("adds the entries up, so many parts under the limit each can't pass it together", () => {
    const parts = [0, 1, 2].map((i) => ({ name: `p${i}`, data: Buffer.alloc(400) }));
    expect([zipWithinLimit(zip(parts), 1200), zipWithinLimit(zip(parts), 1199)]).toEqual([
      true,
      false,
    ]);
  });

  it("counts a stored entry's bytes too", () => {
    const bytes = zip([{ name: "a", data: Buffer.alloc(1001), method: 0 }]);
    expect(zipWithinLimit(bytes, 1000)).toBe(false);
  });

  // Each zip below would be read differently by jszip (mammoth's unzipper) than by a walk that
  // trusts the end record, and would hand mammoth an entry the walk never inflated.
  const small = { name: "word/styles.xml", data: Buffer.alloc(100) };
  const bomb = { name: "word/document.xml", data: Buffer.alloc(MAX_DOCX_EXPANDED_BYTES + 1) };

  it("refuses a zip that says it has no entries, since jszip reads them anyway", () => {
    expect(zipWithinLimit(zip([bomb], { count: 0 }))).toBe(false);
  });

  it("refuses a zip that counts fewer entries than its directory holds", () => {
    expect(zipWithinLimit(zip([small, bomb], { count: 1 }))).toBe(false);
  });

  it("refuses a zip64 marker in the directory size, which sends jszip elsewhere", () => {
    expect(zipWithinLimit(zip([small], { dirSize: 0xffffffff }))).toBe(false);
  });

  it("refuses a gap between the directory and the end record, which shifts jszip's offsets", () => {
    expect(zipWithinLimit(zip([small], { gap: 64 }))).toBe(false);
  });

  it("passes the same small zip when it tells the truth", () => {
    expect(zipWithinLimit(zip([small]))).toBe(true);
  });

  it("refuses what isn't a readable zip", () => {
    expect([
      zipWithinLimit(new TextEncoder().encode("PK\u0003\u0004 not really a zip")),
      zipWithinLimit(new Uint8Array(0)),
      zipWithinLimit(sampleDocx().subarray(0, 200)),
    ]).toEqual([false, false, false]);
  });
});

describe("resumeBytesToText on a zip bomb", () => {
  it("says it couldn't read the DOCX before mammoth inflates anything", async () => {
    const bomb = zip([
      { name: "word/document.xml", data: Buffer.alloc(MAX_DOCX_EXPANDED_BYTES + 1) },
    ]);
    await expect(resumeBytesToText("cv.docx", bomb)).rejects.toThrow(
      "cv.docx: could not read the DOCX",
    );
  });
});
