import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { PREVIEW_MAX_BYTES, type PreviewText } from "@northstar/profile";
import { z } from "zod";

// Parses a stranger's resume in its own process (NS-540, ADR-0086 item 3), never in the API's.
// pdf.js inflates streams and decodes images into buffers outside V8's heap, so a heap limit
// alone never bounds it: a 1 MB PDF reached 2.2 GB. The process runs under `prlimit` with a hard
// cap on its data memory, which counts those buffers, plus V8's own heap cap, a CPU limit, no
// core dump (a killed parse would otherwise write the stranger's file to disk) and a
// 5-second wall clock (SIGKILL), one parse at a time, with an empty environment. A parse that
// crashes, hits a limit, runs out of time or can't start is the same `{ ok: false }` (the
// endpoint's `unreadable`). Where `prlimit` is missing nothing is parsed (like the OCR in
// packages/profile/src/scan.ts). Its stderr is dropped, so nothing about a file reaches a log.

export const PARSE_LIMITS = {
  // The process's data memory (RLIMIT_DATA): V8's heap, pdf.js's buffers, mammoth's.
  dataBytes: 512 * 1024 * 1024,
  // V8's own heap inside that, so a runaway object graph fails early and cleanly.
  heapMb: 256,
  cpuSeconds: 5,
  timeoutMs: 5_000,
};
export type ParseLimits = typeof PARSE_LIMITS;

// What the process answers, checked again here: the code is ours, but its input isn't.
const Answer = z.union([
  z.object({
    ok: z.literal(true),
    // The child cuts the text to the preview's limit; a longer answer is refused, not trusted.
    text: z.string().refine((t) => Buffer.byteLength(t, "utf8") <= PREVIEW_MAX_BYTES),
    pages: z.number().int().nonnegative().nullable(),
  }),
  z.object({ ok: z.literal(false) }),
]);

// How the child starts: `prlimit` (by a fixed PATH, never the API's own) and the Node arguments.
// Tests replace the Node arguments with a few lines of their own; the limits always apply.
export type ParseCommand = { prlimit: string; node: (kind: "pdf" | "docx") => string[] };

// The child's file next to this one: built `.js` when the API runs, the `.ts` source under the
// tests, which Node reads with its type stripping.
function childCommand(limits: ParseLimits): ParseCommand {
  const source = import.meta.url.endsWith(".ts");
  const file = fileURLToPath(
    new URL(source ? "./preview-parse-child.ts" : "./preview-parse-child.js", import.meta.url),
  );
  return {
    prlimit: "prlimit",
    node: (kind) => [
      `--max-old-space-size=${limits.heapMb}`,
      ...(source ? ["--experimental-strip-types", "--no-warnings"] : []),
      file,
      kind,
    ],
  };
}

// The answer to send back is at most 8,000 bytes of text, escaped: far under this.
const MAX_ANSWER_BYTES = 128 * 1024;

export type PreviewParser = (file: {
  kind: "pdf" | "docx";
  bytes: Uint8Array;
}) => Promise<PreviewText>;

export function createPreviewParser(
  limits: ParseLimits = PARSE_LIMITS,
  command: ParseCommand = childCommand(limits),
): PreviewParser {
  // One parse at a time: each waits for the one before it to end, however it ended.
  let last: Promise<unknown> = Promise.resolve();
  return (input) => {
    const run = last.then(() => parseOnce(input, limits, command));
    last = run.catch(() => undefined);
    return run;
  };
}

// prlimit's arguments: the limits, then Node and its own arguments. One place, so a test can
// check that Node starts under exactly these.
export function limitArgs(limits: ParseLimits, nodeArgs: string[]): string[] {
  return [
    `--data=${limits.dataBytes}`,
    `--cpu=${limits.cpuSeconds}`,
    // A parse killed by a limit dumps core by default, and the dump holds the file.
    "--core=0",
    "--",
    process.execPath,
    ...nodeArgs,
  ];
}

// How the child runs, wherever it's started from.
export const CHILD_OPTIONS = {
  // No secret reaches the process that reads untrusted bytes: only where to find prlimit.
  env: { PATH: "/usr/bin:/bin" },
  // Never the API's own folder (it may be the checkout): anything left lands in tmp.
  cwd: tmpdir(),
};

function parseOnce(
  input: { kind: "pdf" | "docx"; bytes: Uint8Array },
  limits: ParseLimits,
  command: ParseCommand,
): Promise<PreviewText> {
  return new Promise((resolve) => {
    const child = execFile(
      command.prlimit,
      limitArgs(limits, command.node(input.kind)),
      {
        ...CHILD_OPTIONS,
        encoding: "utf8",
        timeout: limits.timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: MAX_ANSWER_BYTES,
      },
      (error, stdout) => {
        // Any failure (no prlimit, a limit hit, a crash, the clock) is the same refusal.
        if (error) return resolve({ ok: false });
        let raw: unknown;
        try {
          raw = JSON.parse(stdout);
        } catch {
          return resolve({ ok: false });
        }
        const parsed = Answer.safeParse(raw);
        resolve(parsed.success ? parsed.data : { ok: false });
      },
    );
    // A child that dies before reading all of stdin closes the pipe: a refusal, never a throw.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input.bytes);
  });
}
