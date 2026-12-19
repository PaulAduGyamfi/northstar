import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  CHILD_OPTIONS,
  createPreviewParser,
  limitArgs,
  PARSE_LIMITS,
  type ParseCommand,
} from "./preview-parse.js";

// The public preview's parse process (NS-540, ADR-0086 item 3). The real child reads the profile
// package's synthetic fixtures and a synthetic bomb; `node -e` children stand in for a process
// that hangs, answers wrongly or reads its environment. Local processes only, never the network.

const sample = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../packages/profile/src/test/fixtures/${name}`, import.meta.url)),
  );

// A child made from a few lines of code, still started under prlimit with the same limits.
const fake = (code: string): ParseCommand => ({ prlimit: "prlimit", node: () => ["-e", code] });

const one = new Uint8Array(1);

// The one line V8 may print when `--jitless` turns wasm off.
const V8_WASM_WARNING = "Warning: disabling flag --expose_wasm due to conflicting flags\n";

describe("the preview's parse process", () => {
  it("leaves room for Node to start under its limits", () => {
    // Plain Node, no file: what it prints, its exit and its errors, so a machine where the limits
    // are too tight says why instead of refusing every file.
    const run = spawnSync(
      "prlimit",
      limitArgs(PARSE_LIMITS, ["-e", 'process.stdout.write("started")']),
      { ...CHILD_OPTIONS, encoding: "utf8", timeout: 10_000 },
    );
    // Without a JIT, V8 turns wasm off and may say so in one line (Paul allowed exactly that line
    // in NS-579, #1475; Node 24 refuses a flag that would silence it). Nothing else may appear.
    const stderr = run.stderr === V8_WASM_WARNING ? "" : run.stderr;
    expect({ status: run.status, signal: run.signal, stdout: run.stdout, stderr }).toEqual({
      status: 0,
      signal: null,
      stdout: "started",
      stderr: "",
    });
  });

  it("reads a PDF's text and page count in its own process", async () => {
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

  it("reads a DOCX in its own process", async () => {
    const parse = createPreviewParser();
    const read = await parse({ kind: "docx", bytes: sample("sample.docx") });
    expect([read.ok, read.ok && read.text.includes("Alex Example")]).toEqual([true, true]);
  });

  it("refuses a file it can't read", async () => {
    const parse = createPreviewParser();
    const bytes = new TextEncoder().encode("%PDF-1.4 not really a pdf");
    expect(await parse({ kind: "pdf", bytes })).toEqual({ ok: false });
  });

  it("refuses a small PDF that inflates past its memory, outside V8's heap", async () => {
    // 160 MB of page text in a small file, behind a comment a text scan would miss.
    const bomb = deflateSync(Buffer.alloc(160 * 1024 * 1024, 0x20), { level: 9 });
    const bytes = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
      Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
      Buffer.from(
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R >>\nendobj\n",
      ),
      Buffer.from(`4 0 obj\n<< /Filter /FlateDecode /Length ${bomb.length} >> %note\nstream\n`),
      bomb,
      Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
    ]);
    const parse = createPreviewParser({ ...PARSE_LIMITS, dataBytes: 192 * 1024 * 1024 });
    expect([bytes.length < 1024 * 1024, await parse({ kind: "pdf", bytes })]).toEqual([
      true,
      { ok: false },
    ]);
  }, 30_000);

  it("lets the process write no core dump, and starts it outside the API's own folder", async () => {
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(
        'const core = require("node:fs").readFileSync("/proc/self/limits", "utf8").split("\\n").find((l) => l.startsWith("Max core file size")).split(/\\s{2,}/).slice(1, 3).join(); process.stdout.write(JSON.stringify({ ok: true, text: core + " " + process.cwd(), pages: 0 }));',
      ),
    );
    expect(await parse({ kind: "pdf", bytes: one })).toEqual({
      ok: true,
      text: `0,0 ${tmpdir()}`,
      pages: 0,
    });
  });

  it("refuses a parse that runs past its wall clock", async () => {
    const parse = createPreviewParser(
      { ...PARSE_LIMITS, timeoutMs: 300 },
      fake("setInterval(() => {}, 1000);"),
    );
    expect(await parse({ kind: "pdf", bytes: one })).toEqual({ ok: false });
  });

  it("gives the process no environment but where to find prlimit", async () => {
    process.env.NORTHSTAR_PREVIEW_TEST = "test-key";
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(
        "process.stdout.write(JSON.stringify({ ok: true, text: Object.keys(process.env).join(), pages: 0 }));",
      ),
    );
    const read = await parse({ kind: "pdf", bytes: one });
    delete process.env.NORTHSTAR_PREVIEW_TEST;
    expect(read).toEqual({ ok: true, text: "PATH", pages: 0 });
  });

  it("refuses an answer that isn't text or a refusal", async () => {
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake("process.stdout.write(JSON.stringify({ ok: true, text: 1 }));"),
    );
    expect(await parse({ kind: "pdf", bytes: one })).toEqual({ ok: false });
  });

  it("refuses an answer longer than the preview's text limit", async () => {
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake('process.stdout.write(JSON.stringify({ ok: true, text: "x".repeat(8001), pages: 1 }));'),
    );
    expect(await parse({ kind: "pdf", bytes: one })).toEqual({ ok: false });
  });

  it("refuses rather than parse when prlimit isn't there", async () => {
    const parse = createPreviewParser(PARSE_LIMITS, {
      prlimit: "/nonexistent/prlimit",
      node: () => ["-e", ""],
    });
    expect(await parse({ kind: "pdf", bytes: one })).toEqual({ ok: false });
  });

  it("runs one parse at a time", async () => {
    // Each child takes a lock file only it may hold while it runs; a second at once would fail.
    const lock = join(tmpdir(), `preview-parse-${process.pid}.lock`);
    const parse = createPreviewParser(
      PARSE_LIMITS,
      fake(`
        const fs = require("node:fs");
        let held = true;
        try { fs.writeFileSync(${JSON.stringify(lock)}, "", { flag: "wx" }); } catch { held = false; }
        setTimeout(() => {
          if (held) fs.unlinkSync(${JSON.stringify(lock)});
          process.stdout.write(JSON.stringify(held ? { ok: true, text: "", pages: 0 } : { ok: false }));
        }, 100);
      `),
    );
    const answers = await Promise.all([1, 2, 3].map(() => parse({ kind: "pdf", bytes: one })));
    expect(answers).toEqual(Array(3).fill({ ok: true, text: "", pages: 0 }));
  });
});
