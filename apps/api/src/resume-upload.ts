import { createHash, randomUUID } from "node:crypto";
import { HeldBack } from "@northstar/llm";
import {
  docxLayoutAvailable,
  type ImportResult,
  inspectDocument,
  scanResume,
} from "@northstar/profile";
import { type Span, trace } from "@opentelemetry/api";
import { z } from "zod";
import { type AnyEndpoint, endpoint, type Result } from "./endpoint.js";

// POST /profile/resume (NS-299, CPG-001/002): "Add your resume" in Settings. The same import as
// `profile import-resume` (the profile-extract route, its provenance check, one write), behind the
// same switch, breaker and spend cap. The file is checked by name, size and its first bytes before
// anything reads it, is retained locally after a successful PDF or DOCX import. The
// answer is a fixed outcome and counts: never resume text, the file's name, an id or an error
// message, since the resume is Paul's own data (NFR-SEC-004, OBS-001).

// The largest resume taken, as the issue sets it.
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
// 5 MiB in base64 (4 characters per 3 bytes, rounded up).
const MAX_BASE64_CHARS = Math.ceil(MAX_RESUME_BYTES / 3) * 4;
// Room for the base64, the file's name and the JSON around them.
const RESUME_MAX_BODY = MAX_BASE64_CHARS + 4096;

// bin.ts binds these to packages/profile's reader and import, on Paul's candidate.
export type ResumeUploadPorts = {
  // Bytes to plain text (resumeBytesToText); throws on a file it can't read.
  readText: (fileName: string, bytes: Uint8Array) => Promise<string>;
  // The import (importResume); throws HeldBack when the switch, breaker or cap holds the call.
  runImport: (
    fileName: string,
    text: string,
    original: Uint8Array | undefined,
    recoverVerified: boolean,
  ) => Promise<ImportResult>;
  // Rebuilds the Career DNA report after a new import, as `profile import-resume` does (NS-306,
  // DNA-008): true when it was rebuilt, found unchanged or had nothing to build from; false when
  // it was refused. Optional so a caller without it still imports.
  refreshCareerDna?: () => Promise<boolean>;
  // Whether a real Claude key is set (`isRealKey`, never the key). False answers `503 no_key`
  // before anything is read, so the page can say what's missing (the first-run pass, 2026-12-10).
  // Optional: a caller without it imports as before.
  hasClaudeKey?: boolean;
};

// The session can attest corrections only for the same inspected PDF. Retain
// a digest and a short-lived opaque reference here, never the text or bytes.
const tickets = new Map<string, { binding: string; expires: number }>();
function binding(session: string, digest: string) {
  return createHash("sha256").update(session).update(digest).digest("hex");
}
const Review = z.object({
  ticket: z.uuid(),
  text: z.string().trim().min(40).max(40000),
  confirmed: z.literal(true),
});
const Scan = z.union([
  z.object({ kind: z.enum(["damaged", "protected", "limit", "missing", "failed", "digital"]) }),
  z.object({ kind: z.enum(["scan", "mixed"]), text: z.string(), ticket: z.uuid() }),
]);
const Upload = z.object({
  fileName: z.string().min(1).max(255),
  contentBase64: z.string().max(MAX_BASE64_CHARS),
});

// Fixed outcomes and counts only.
const Uploaded = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("added"),
    // Roles in the resume, and its lines of experience (atoms).
    jobs: z.number().int().nonnegative(),
    lines: z.number().int().nonnegative(),
    skippedDetails: z.number().int().positive().optional(),
    skippedLinks: z.number().int().positive().optional(),
    // Set when the Career DNA report couldn't be rebuilt now (NS-306); the import still stands.
    careerDnaLater: z.literal(true).optional(),
  }),
  // The same resume again: nothing new is stored, but Career DNA is rebuilt, so adding it again
  // brings back a report an earlier rebuild missed (NS-306).
  z.object({ outcome: z.literal("unchanged"), careerDnaLater: z.literal(true).optional() }),
  z.object({ outcome: z.literal("unreadable") }),
  z.object({
    outcome: z.literal("not_matched"),
    reason: z
      .enum([
        "role",
        "education",
        "atom",
        "skill",
        "certification",
        "link",
        "refused",
        "truncated",
        "invalid_output",
      ])
      .optional(),
    itemNumber: z.number().int().positive().optional(),
  }),
]);
type Uploaded = z.infer<typeof Uploaded>;

type Kind = "pdf" | "docx" | "text";
const KIND_OF: Record<string, Kind> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".txt": "text",
  ".md": "text",
};

// The name's last part only (a browser sends just that; anything before a slash is dropped), or
// null for a name with a control character or no file name left.
export function uploadName(raw: string): string | null {
  const name = raw.split(/[/\\]/).pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
  if (name.length === 0 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export function kindOf(name: string): Kind | null {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? null : (KIND_OF[name.slice(dot).toLowerCase()] ?? null);
}

// Base64 with its padding only at the end and a length that's a multiple of 4, so its decoded
// size is known before decoding. One character class, never a repeated group: a repeated group
// can overflow V8's regex stack on a 7 MB string.
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
export const isBase64 = (s: string) => s.length % 4 === 0 && BASE64.test(s);

export function decodedSize(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return (b64.length / 4) * 3 - padding;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // a DOCX is a zip
const startsWith = (bytes: Uint8Array, magic: number[]) => magic.every((b, i) => bytes[i] === b);

// Whether the bytes look like the type the name says: a renamed file is refused before a parser
// sees it.
export function looksLike(kind: Kind, bytes: Uint8Array): boolean {
  if (kind === "pdf") return startsWith(bytes, PDF_MAGIC);
  if (kind === "docx") return startsWith(bytes, ZIP_MAGIC);
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

type PreparedUpload = { reviewedText?: string; name: string; kind: Kind; bytes: Uint8Array };

// Validate before accepting the work. Neither entry point starts a reader on a rejected file.
function prepareUpload(
  { fileName, contentBase64 }: z.infer<typeof Upload>,
  ports: ResumeUploadPorts,
  span: Span,
): Result<PreparedUpload> {
  const refuse = (error: string) => {
    span.setAttribute("northstar.resume.outcome", error);
    return { ok: false as const, status: 400 as const, error };
  };
  const name = uploadName(fileName);
  if (name === null) return refuse("file_name");
  const kind = kindOf(name);
  if (kind === null) return refuse("file_type");
  if (!isBase64(contentBase64)) return refuse("file_type");
  const size = decodedSize(contentBase64);
  if (size === 0) return refuse("empty");
  if (size > MAX_RESUME_BYTES) return refuse("too_large");
  const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
  if (!looksLike(kind, bytes)) return refuse("file_type");

  // Reading a resume needs Claude; without a key the call would fail later with no reason.
  if (ports.hasClaudeKey === false) {
    span.setAttribute("northstar.resume.outcome", "no_key");
    return { ok: false, status: 503, error: "no_key" };
  }
  return { ok: true, body: { name, kind, bytes } };
}

// Only a fixed section and its one-based position may leave the import. An evidence
// link belongs to an experience entry, so its index is not a position in the links list.
function mismatch(result: Extract<ImportResult, { kind: "rejected" | "model" }>): Uploaded {
  if (result.kind === "model") {
    const reasons = {
      Refused: "refused",
      Truncated: "truncated",
      InvalidOutput: "invalid_output",
    } as const;
    return { outcome: "not_matched", reason: reasons[result.outcome] };
  }
  const first = result.failures[0];
  if (!first) return { outcome: "not_matched" };
  if (first.item === "atom" && first.problem === "link_not_in_resume") {
    return { outcome: "not_matched", reason: "link" };
  }
  return { outcome: "not_matched", reason: first.item, itemNumber: first.index + 1 };
}

async function importPrepared(
  { name, kind, bytes, reviewedText }: PreparedUpload,
  ports: ResumeUploadPorts,
  span: Span,
  mode: "background" | "immediate",
): Promise<Result<Uploaded>> {
  const answer = (body: Uploaded) => {
    span.setAttribute("northstar.resume.outcome", body.outcome);
    return { ok: true as const, body };
  };
  let text: string;
  try {
    text = reviewedText ?? (await ports.readText(name, bytes));
  } catch {
    // No text found, or the reader failed: its message names the file, so it isn't passed on.
    return answer({ outcome: "unreadable" });
  }
  let result: ImportResult;
  try {
    const run = () =>
      ports.runImport(name, text, kind === "text" ? undefined : bytes, mode === "background");
    result = await run();
    // Only these outcomes prove no write was attempted. The second pass rechecks
    // the current hash, gateway limits and provenance, and can never start a third.
    if (
      mode === "background" &&
      (result.kind === "rejected" ||
        (result.kind === "model" && result.outcome === "InvalidOutput"))
    ) {
      span.setAttribute("northstar.resume.retry", result.kind);
      result = await run();
    }
  } catch (error) {
    // The switch, the breaker or the spend cap held the call: nothing was called or written.
    const held = error instanceof HeldBack;
    span.setAttribute("northstar.resume.outcome", held ? "paused" : "unavailable");
    // The error's class only: a database error's message can quote resume text.
    if (!held && error instanceof Error) span.setAttribute("northstar.resume.error", error.name);
    return { ok: false, status: 503, error: held ? "paused" : "unavailable" };
  }
  switch (result.kind) {
    case "imported": {
      const added = {
        outcome: "added" as const,
        jobs: result.counts.roles,
        lines: result.counts.atoms,
        ...(result.skippedDetails ? { skippedDetails: result.skippedDetails } : {}),
        ...(result.skippedLinks ? { skippedLinks: result.skippedLinks } : {}),
      };
      const later = !(await refreshed(ports, span));
      return answer(later ? { ...added, careerDnaLater: true } : added);
    }
    case "unchanged": {
      // A rebuild that finds nothing new stores nothing, so it is safe to run again.
      const later = !(await refreshed(ports, span));
      return answer(
        later ? { outcome: "unchanged", careerDnaLater: true } : { outcome: "unchanged" },
      );
    }
    // The provenance check refused the extraction, or the model's answer wasn't usable.
    case "rejected":
    case "model":
      return answer(mode === "background" ? mismatch(result) : { outcome: "not_matched" });
  }
}

const Working = z.object({ state: z.literal("working") });
const Progress = z.discriminatedUnion("state", [
  Working,
  z.object({ state: z.literal("done"), result: Uploaded }),
  z.object({
    state: z.literal("failed"),
    error: z.enum(["paused", "unavailable"]),
    status: z.literal(503),
  }),
]);
type Progress = z.infer<typeof Progress>;
type Task = { fingerprint: string; progress: Progress; expiresAt: number };
const ACCEPTED = { ok: true, body: { state: "working" } } as const;
const BUSY = { ok: false, status: 409, error: "busy" } as const;
const UNKNOWN = { ok: false, status: 404, error: "not_found" } as const;
const RESULT_TTL_MS = 30 * 60_000;
const MAX_RESULTS = 32;

// The session cookie never enters the task store. An upload ID alone grants no access.
const taskKey = (session: string, uploadId: string) =>
  createHash("sha256").update(session).update(uploadId).digest("hex");

// One local profile per API process (ADR-0018). Both upload routes share one slot, so
// a second tab cannot start an import that would race the first to replace the profile.
export function resumeUploadEndpoints(ports: ResumeUploadPorts, now = Date.now): AnyEndpoint[] {
  let busy = false;
  const tasks = new Map<string, Task>();
  const tracer = trace.getTracer("@northstar/api");
  function lookup(key: string) {
    const time = now();
    for (const [id, task] of tasks) if (task.expiresAt <= time) tasks.delete(id);
    return tasks.get(key);
  }

  // Only the running operation holds the file. The short-lived record contains fixed
  // outcomes, counts and a digest used to reject the same ID with different content.
  function schedule(task: Task, file: PreparedUpload) {
    setImmediate(() => {
      void tracer.startActiveSpan("resume.import", async (span) => {
        try {
          const result = await importPrepared(file, ports, span, "background");
          task.progress = result.ok
            ? { state: "done", result: result.body }
            : {
                state: "failed",
                status: 503,
                error: result.error === "paused" ? "paused" : "unavailable",
              };
        } catch {
          span.setAttribute("northstar.resume.outcome", "unavailable");
          task.progress = { state: "failed", status: 503, error: "unavailable" };
        } finally {
          task.expiresAt = now() + RESULT_TTL_MS;
          busy = false;
          span.end();
        }
      });
    });
  }

  return [
    endpoint({
      method: "POST",
      path: "/profile/resume",
      auth: "session",
      maxBodyBytes: RESUME_MAX_BODY,
      input: Upload,
      output: Uploaded,
      handler: async (input, { span }) => {
        if (busy) return BUSY;
        const file = prepareUpload(input, ports, span);
        if (!file.ok) return file;
        busy = true;
        try {
          return await importPrepared(file.body, ports, span, "immediate");
        } finally {
          busy = false;
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/profile/resume-start",
      auth: "session",
      maxBodyBytes: RESUME_MAX_BODY + 240000,
      input: Upload.extend({ uploadId: z.uuid(), review: Review.optional() }),
      output: Working,
      handler: async (input, { session, span }) => {
        if (!session) return UNKNOWN;
        const key = taskKey(session, input.uploadId);
        const previous = lookup(key);
        if (!previous && busy) return BUSY;
        const file = prepareUpload(input, ports, span);
        if (!file.ok) return file;
        if (input.review) {
          const entry = tickets.get(input.review.ticket);
          const digest = createHash("sha256").update(file.body.bytes).digest("hex");
          if (
            file.body.kind !== "pdf" ||
            !entry ||
            entry.expires < Date.now() ||
            entry.binding !== binding(session, digest)
          )
            return { ok: false, status: 400, error: "review_expired" };
          file.body.reviewedText = input.review.text;
        }
        const fingerprint = createHash("sha256")
          .update(file.body.name)
          .update("\0")
          .update(file.body.bytes)
          .update("\0")
          .update(file.body.reviewedText ?? "")
          .digest("hex");
        // Repeat the acknowledgement even when the original response was lost. The
        // status endpoint remains the sole source of the final result.
        if (previous) {
          return previous.fingerprint === fingerprint
            ? ACCEPTED
            : { ok: false, status: 409, error: "conflict" };
        }
        if (tasks.size >= MAX_RESULTS) {
          const oldest = tasks.keys().next().value;
          if (oldest !== undefined) tasks.delete(oldest);
        }
        const task: Task = { fingerprint, progress: ACCEPTED.body, expiresAt: Infinity };
        tasks.set(key, task);
        busy = true;
        schedule(task, file.body);
        span.setAttribute("northstar.resume.outcome", "accepted");
        return ACCEPTED;
      },
    }),
    endpoint({
      method: "GET",
      path: "/profile/resume-status",
      auth: "session",
      input: z.object({ uploadId: z.uuid() }),
      output: Progress,
      handler: async ({ uploadId }, { session }) => {
        const task = session && lookup(taskKey(session, uploadId));
        return task ? { ok: true, body: task.progress } : UNKNOWN;
      },
    }),
  ];
}

// Runs the Career DNA refresh after a new import. The import is already stored, so a refusal or a
// thrown error never fails the upload (ADR-0007): it answers false and the page says the report
// will update next time. Only the error's class goes on the span: its message could quote the
// resume.
async function refreshed(ports: ResumeUploadPorts, span: Span): Promise<boolean> {
  if (ports.refreshCareerDna === undefined) return true;
  let ok: boolean;
  try {
    ok = await ports.refreshCareerDna();
  } catch (error) {
    span.setAttribute(
      "northstar.resume.career_dna_error",
      error instanceof Error ? error.name : "Error",
    );
    ok = false;
  }
  span.setAttribute("northstar.resume.career_dna", ok ? "updated" : "later");
  return ok;
}

// Local, read-only inspection uses the same bounded upload envelope as importing.
export function resumeReadinessEndpoints(): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/profile/resume-readiness",
      auth: "session",
      input: z.object({}),
      output: z.object({ docxLayout: z.boolean() }),
      handler: async () => ({ ok: true, body: { docxLayout: await docxLayoutAvailable() } }),
    }),
    endpoint({
      method: "POST",
      path: "/profile/resume-inspect",
      auth: "session",
      maxBodyBytes: RESUME_MAX_BODY,
      input: Upload,
      output: z.object({
        scan: Scan.optional(),
        checked: z.boolean(),
        comments: z.boolean(),
        hiddenText: z.boolean(),
        metadata: z.boolean(),
      }),
      handler: async ({ fileName, contentBase64 }, { session }) => {
        const name = uploadName(fileName);
        if (
          !name ||
          !kindOf(name) ||
          !isBase64(contentBase64) ||
          decodedSize(contentBase64) > MAX_RESUME_BYTES ||
          decodedSize(contentBase64) === 0
        )
          return { ok: false, status: 400, error: "invalid_file" };
        const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
        const kind = kindOf(name);
        if (kind === null || !looksLike(kind, bytes))
          return { ok: false, status: 400, error: "invalid_file" };
        const inspected = await inspectDocument(name, bytes);
        if (kind !== "pdf" || !session) return { ok: true, body: inspected };
        const scan = await scanResume(bytes);
        if (!("text" in scan)) return { ok: true, body: { ...inspected, scan } };
        const ticket = randomUUID();
        for (const [id, data] of tickets)
          if (data.expires < Date.now() || tickets.size >= 32) tickets.delete(id);
        tickets.set(ticket, {
          binding: binding(session, scan.sha256),
          expires: Date.now() + 30 * 60000,
        });
        return {
          ok: true,
          body: { ...inspected, scan: { kind: scan.kind, text: scan.text, ticket } },
        };
      },
    }),
  ];
}

// Retirement changes future profile/tailoring reads, never historical attachments.
const TrackChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("name"),
    current: z.uuid(),
    id: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  }),
  z.strictObject({
    action: z.enum(["activate", "forget"]),
    current: z.uuid().nullable(),
    id: z.uuid(),
  }),
]);

export function resumeManagementEndpoints(ports: {
  readMode: () => Promise<boolean>;
  saveMode: (originalOnly: boolean) => Promise<void>;
  tracks?: () => Promise<{ id: string; name: string | null; fileName: string }[]>;
  track?: (input: z.infer<typeof TrackChange>) => Promise<boolean>;
  current: () => Promise<{ sourceId: string; fileName: string; canName?: boolean } | null>;
  remove: (sourceId: string) => Promise<"removed" | "already" | "changed" | "not_found">;
}): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/profile/resume",
      auth: "session",
      input: z.object({}),
      output: z.object({
        resume: z
          .object({ sourceId: z.uuid(), fileName: z.string(), canName: z.boolean().optional() })
          .nullable(),
        tracks: z
          .array(z.object({ id: z.uuid(), name: z.string(), fileName: z.string() }))
          .optional(),
      }),
      handler: async () => {
        try {
          const tracks = await ports.tracks?.();
          return {
            ok: true,
            body: {
              resume: await ports.current(),
              ...(tracks
                ? { tracks: tracks.map((t) => ({ ...t, name: t.name ?? t.fileName })) }
                : {}),
            },
          };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/profile/resume/track",
      auth: "session",
      input: TrackChange,
      output: z.object({ saved: z.literal(true) }),
      handler: async (input) => {
        try {
          if (!(await ports.track?.(input))) return { ok: false, status: 409, error: "changed" };
          return { ok: true, body: { saved: true as const } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/profile/resume/mode",
      auth: "session",
      input: z.object({ originalOnly: z.boolean() }).strict(),
      output: z.object({ originalOnly: z.boolean() }),
      handler: async ({ originalOnly }) => {
        try {
          await ports.saveMode(originalOnly);
          return { ok: true, body: { originalOnly } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
    endpoint({
      method: "GET",
      path: "/profile/resume/mode",
      auth: "session",
      input: z.object({}),
      output: z.object({ originalOnly: z.boolean() }),
      handler: async () => {
        try {
          return { ok: true, body: { originalOnly: await ports.readMode() } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/profile/resume/remove",
      auth: "session",
      input: z.object({ sourceId: z.uuid() }),
      output: z.object({ result: z.enum(["removed", "already"]) }),
      handler: async ({ sourceId }) => {
        try {
          const result = await ports.remove(sourceId);
          if (result === "changed") return { ok: false, status: 409, error: "changed" };
          if (result === "not_found") return { ok: false, status: 404, error: "not_found" };
          return { ok: true, body: { result } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
  ];
}
