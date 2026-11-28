import { inflateRawSync } from "node:zlib";

// A guard against a zip bomb in a DOCX (NS-299): a DOCX is a zip, and mammoth inflates its parts
// whole in memory, so a 5 MB upload could expand to gigabytes and take the API down. Before mammoth
// sees the file, each entry is inflated here with zlib's hard output cap, so the real expanded
// size is checked, not only the size the zip claims. Plain code, no dependency.

// A resume's DOCX expands to well under a megabyte of XML; 20 MiB leaves room for embedded images.
export const MAX_DOCX_EXPANDED_BYTES = 20 * 1024 * 1024;
// More entries than any resume has: each is inflated, so a zip of countless tiny entries stops too.
const MAX_ENTRIES = 1000;

const EOCD = 0x06054b50; // end of central directory
const CENTRAL = 0x02014b50; // central directory entry
const LOCAL = 0x04034b50; // local file header

// Whether the zip's entries, inflated, stay within the limit. False for anything that isn't a
// plain zip this can read (zip64, an unknown compression method, a broken header): mammoth would
// then not get the file at all, and the upload reads as "couldn't read that file".
export function zipWithinLimit(bytes: Uint8Array, limit = MAX_DOCX_EXPANDED_BYTES): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndRecord(buf);
  if (end < 0) return false;
  // Every field of the end record, read the way jszip (mammoth's unzipper) reads it, so the walk
  // below checks exactly the entries jszip will load. Anything jszip would read differently is
  // refused: a zip64 marker in any field (jszip then reads the directory from somewhere else),
  // counts that disagree, or a directory that doesn't end right at the end record (jszip then
  // shifts every offset by the gap).
  const disk = buf.readUInt16LE(end + 4);
  const dirDisk = buf.readUInt16LE(end + 6);
  const entriesOnDisk = buf.readUInt16LE(end + 8);
  const entries = buf.readUInt16LE(end + 10);
  const dirSize = buf.readUInt32LE(end + 12);
  const dirOffset = buf.readUInt32LE(end + 16);
  if (disk !== 0 || dirDisk !== 0) return false;
  if (entries === 0 || entries > MAX_ENTRIES || entriesOnDisk !== entries) return false;
  if (dirSize === 0xffffffff || dirOffset === 0xffffffff || dirOffset + dirSize !== end) {
    return false;
  }

  let used = 0;
  let at = dirOffset;
  for (let i = 0; i < entries; i++) {
    if (at + 46 > end || buf.readUInt32LE(at) !== CENTRAL) return false;
    const method = buf.readUInt16LE(at + 10);
    const compressed = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    // Zip64 sizes and offsets are marked 0xffffffff: no resume needs them.
    if (compressed === 0xffffffff || local === 0xffffffff) return false;
    const size = inflatedSize(buf, local, method, compressed, limit - used);
    if (size === null) return false;
    used += size;
    at += 46 + nameLength + extraLength + commentLength;
  }
  // jszip reads central records until one doesn't start with the signature, whatever the count
  // says: the counted records must fill the directory exactly, so there is no other one.
  return at === end;
}

// The entry's data inflated with at most `room` bytes of output, or null when it would pass that,
// can't be read, or uses a method other than stored (0) or deflate (8).
function inflatedSize(
  buf: Buffer,
  local: number,
  method: number,
  compressed: number,
  room: number,
): number | null {
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL) return null;
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  if (start + compressed > buf.length) return null;
  const data = buf.subarray(start, start + compressed);
  if (method === 0) return data.length <= room ? data.length : null;
  if (method !== 8) return null;
  // No room left: only an entry that inflates to nothing fits (zlib needs a cap of at least 1).
  const cap = Math.max(room, 1);
  try {
    // maxOutputLength stops inflating at the cap and throws, so a bomb never fills memory.
    const size = inflateRawSync(data, { maxOutputLength: cap }).length;
    return size <= room ? size : null;
  } catch {
    return null;
  }
}

// The end-of-central-directory record's offset, searched backwards over the most a zip comment
// allows (65,535 bytes), or -1.
function findEndRecord(buf: Buffer): number {
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  return -1;
}
