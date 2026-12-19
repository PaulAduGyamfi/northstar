import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createPreviewParser, PARSE_LIMITS } from "./preview-parse.js";

// The public preview's parse worker (NS-540, ADR-0086 item 3). The real worker reads the profile
// package's synthetic fixtures; `data:` workers stand in for a file that hangs, eats memory or
// answers wrongly. Loopback and local threads only.

const sample = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../packages/profile/src/test/fixtures/${name}`, import.meta.url)),
  );

// A worker made from a few lines of code, for the cases a real file can't produce on demand.
const fake = (code: string) => ({
  url: new URL(`data:text/javascript,${encodeURIComponent(code)}`),
  execArgv: [],
});

describe("the preview's parse worker", () => {
  it("reads a PDF's text and page count in its own thread", async () => {
    const parse = createPreviewParser();
    expect(await parse({ kind: "pdf", bytes: sample("sample.pdf") })).toEqual({
      ok: true,
      text: [
        "Alex Example",
        "Senior Software Engineer, Example Payments",
        "Made payment retries idempotent in Go and Postgres.",
      ].join("\n"),
      pages: 1,
    });
  });

  it("reads a DOCX in its own thread", async () => {
    const parse = createPreviewParser();
    const read = await parse({ kind: "docx", bytes: sample("sample.docx") });
    expect([read.ok, read.ok && read.text.includes("Alex Example")]).toEqual([true, true]);
  });

  it("refuses a file it can't read", async () => {
    const parse = createPreviewParser();
    const bytes = new TextEncoder().encode("%PDF-1.4 not really a pdf");
    expect(await parse({ kind: "pdf", bytes })).toEqual({ ok: false });
  });

  it("refuses a parse that runs past its wall clock", async () => {
    const parse = createPreviewParser(
      { ...PARSE_LIMITS, timeoutMs: 200 },
      fake("setInterval(() => {}, 1000);"),
    );
    expect(await parse({ kind: "pdf", bytes: new Uint8Array(1) })).toEqual({ ok: false });
  });

  it("refuses a parse that runs out of its memory", async () => {
    const parse = createPreviewParser(
      { heapMb: 16, timeoutMs: 20_000 },
      fake("const held = []; for (;;) held.push(new Array(1_000_000).fill(1.5));"),
    );
    expect(await parse({ kind: "pdf", bytes: new Uint8Array(1) })).toEqual({ ok: false });
    // V8 collects hard before it gives up, which takes a few seconds even at 16 MB.
  }, 30_000);

  it("gives the worker no environment, so it can read none of the API's settings", async () => {
    process.env.NORTHSTAR_PREVIEW_TEST = "test-key";
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(
        'import { parentPort } from "node:worker_threads"; parentPort.postMessage({ ok: true, text: JSON.stringify(Object.keys(process.env)), pages: 0 });',
      ),
    );
    const read = await parse({ kind: "pdf", bytes: new Uint8Array(1) });
    delete process.env.NORTHSTAR_PREVIEW_TEST;
    expect(read).toEqual({ ok: true, text: "[]", pages: 0 });
  });

  it("refuses an answer longer than the preview's text limit", async () => {
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(
        'import { parentPort } from "node:worker_threads"; parentPort.postMessage({ ok: true, text: "x".repeat(8001), pages: 1 });',
      ),
    );
    expect(await parse({ kind: "pdf", bytes: new Uint8Array(1) })).toEqual({ ok: false });
  });

  it("refuses, rather than throws, when the worker can't start", async () => {
    const parse = createPreviewParser(PARSE_LIMITS, {
      url: new URL("data:text/javascript,"),
      execArgv: ["--not-a-real-node-option"],
    });
    expect(await parse({ kind: "pdf", bytes: new Uint8Array(1) })).toEqual({ ok: false });
  });

  it("refuses an answer that isn't text or a refusal", async () => {
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(
        'import { parentPort } from "node:worker_threads"; parentPort.postMessage({ ok: true, text: 1 });',
      ),
    );
    expect(await parse({ kind: "pdf", bytes: new Uint8Array(1) })).toEqual({ ok: false });
  });

  it("runs one parse at a time", async () => {
    // Each fake worker counts itself in shared memory while it runs, and records the most seen.
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(`
        import { parentPort, workerData } from "node:worker_threads";
        const counts = new Int32Array(workerData.bytes.buffer);
        const now = Atomics.add(counts, 0, 1) + 1;
        if (now > Atomics.load(counts, 1)) Atomics.store(counts, 1, now);
        Atomics.wait(counts, 2, 0, 50);
        Atomics.sub(counts, 0, 1);
        parentPort.postMessage({ ok: false });
      `),
    );
    const bytes = new Uint8Array(new SharedArrayBuffer(12));
    await Promise.all([1, 2, 3].map(() => parse({ kind: "pdf", bytes })));
    expect(new Int32Array(bytes.buffer)[1]).toBe(1);
  });
});
