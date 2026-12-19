import { Worker } from "node:worker_threads";
import { PREVIEW_MAX_BYTES, type PreviewText } from "@northstar/profile";
import { z } from "zod";

// Parses a stranger's resume in a fenced-off worker thread (NS-540, ADR-0086 item 3): a 256 MB
// heap, a 5-second wall clock, then the thread is terminated, and one parse at a time. A parse
// that crashes, runs out of memory or runs out of time is the same `{ ok: false }` (the endpoint's
// `unreadable`). The worker's own output streams are read and dropped, so nothing it might print
// about a file reaches the API's logs, and the worker gets an empty environment, never the API's
// secrets. The heap limit counts only V8's heap: what pdf.js inflates outside it is bounded by
// pdf-limit.ts in packages/profile, which measures every stream before pdf.js reads the file.
// Callers pass an exact copy of the bytes (the whole buffer behind a view is copied to the worker).

export const PARSE_LIMITS = { heapMb: 256, timeoutMs: 5_000 };

// What the worker answers, checked again here: the worker is ours, but its input isn't.
const Answer = z.union([
  z.object({
    ok: z.literal(true),
    // The worker cuts the text to the preview's limit; a longer answer is refused, not trusted.
    text: z.string().refine((t) => Buffer.byteLength(t, "utf8") <= PREVIEW_MAX_BYTES),
    pages: z.number().int().nonnegative().nullable(),
  }),
  z.object({ ok: z.literal(false) }),
]);

export type PreviewParser = (file: {
  kind: "pdf" | "docx";
  bytes: Uint8Array;
}) => Promise<PreviewText>;

// The worker's file next to this one: built `.js` when the API runs, the `.ts` source under the
// tests, which Node reads with its type stripping.
function workerFile(): { url: URL; execArgv: string[] } {
  const source = import.meta.url.endsWith(".ts");
  return {
    url: new URL(
      source ? "./preview-parse-worker.ts" : "./preview-parse-worker.js",
      import.meta.url,
    ),
    execArgv: source ? ["--experimental-strip-types", "--no-warnings"] : [],
  };
}

export function createPreviewParser(
  limits: { heapMb: number; timeoutMs: number } = PARSE_LIMITS,
  file: { url: URL; execArgv: string[] } = workerFile(),
): PreviewParser {
  // One parse at a time: each waits for the one before it to end, however it ended.
  let last: Promise<unknown> = Promise.resolve();
  return (input) => {
    const run = last.then(() => parseOnce(input, limits, file));
    last = run.catch(() => undefined);
    return run;
  };
}

function parseOnce(
  input: { kind: "pdf" | "docx"; bytes: Uint8Array },
  limits: { heapMb: number; timeoutMs: number },
  file: { url: URL; execArgv: string[] },
): Promise<PreviewText> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(file.url, {
        workerData: input,
        execArgv: file.execArgv,
        resourceLimits: { maxOldGenerationSizeMb: limits.heapMb },
        // No environment: nothing in the thread that reads untrusted bytes can read a secret.
        env: {},
        // Piped here and dropped, never inherited by the API's own stdout and stderr.
        stdout: true,
        stderr: true,
      });
    } catch {
      // A worker that can't start is a refusal too, never a throw at the endpoint.
      resolve({ ok: false });
      return;
    }
    worker.stdout.resume();
    worker.stderr.resume();
    let settled = false;
    // The first of an answer, an error, an exit or the clock settles it; the thread always ends.
    const settle = (answer: PreviewText) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(answer);
    };
    const timer = setTimeout(() => settle({ ok: false }), limits.timeoutMs);
    worker.once("message", (message: unknown) => {
      const parsed = Answer.safeParse(message);
      settle(parsed.success ? parsed.data : { ok: false });
    });
    // `on`, not `once`: a second error with no listener would throw in the API's own process.
    worker.on("error", () => settle({ ok: false }));
    worker.once("exit", () => settle({ ok: false }));
  });
}
