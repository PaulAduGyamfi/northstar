import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { decodedSize, isBase64, looksLike, uploadName } from "./resume-upload.js";

// "Your cover letter" on Settings (NS-390 slice 2a): Paul's own cover letter, a PDF, for a form
// that requires one. Session only, and a change is always his. The file is checked like a resume
// upload (its name ends in .pdf, its first bytes are a PDF's, it isn't empty or over 5 MiB) before
// it is stored, through packages/db's `setCoverLetter` (stored_file, which checks the type, size
// and hash again). No package uses it yet: slice 2b does, once To approve can show it. The answer
// is a fixed outcome: never the file's name, its text or its bytes. bin.ts wires packages/db,
// tests fake it.

// The largest letter taken: stored_file's own limit.
export const MAX_LETTER_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_LETTER_BYTES / 3) * 4;
const LETTER_MAX_BODY = MAX_BASE64_CHARS + 4096;

export type CoverLetterPorts = {
  offer?: () => Promise<boolean>;
  dismiss?: () => Promise<void>;
  read: () => Promise<{ byteSize: number; setAt: Date } | null>;
  save: (bytes: Uint8Array) => Promise<{ saved: boolean }>;
  remove: () => Promise<{ removed: boolean }>;
};

const Upload = z.object({
  fileName: z.string().min(1).max(255),
  contentBase64: z.string().max(MAX_BASE64_CHARS),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function coverLetterEndpoints(ports: CoverLetterPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/cover-letter",
    auth: "session",
    input: z.object({}),
    output: z.object({
      letter: z.object({ byteSize: z.number().int().positive(), setAt: z.string() }).nullable(),
    }),
    handler: async () => {
      try {
        const letter = await ports.read();
        return {
          ok: true,
          body: {
            letter:
              letter === null
                ? null
                : { byteSize: letter.byteSize, setAt: letter.setAt.toISOString() },
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/profile/cover-letter",
    auth: "session",
    maxBodyBytes: LETTER_MAX_BODY,
    input: Upload,
    output: z.object({ outcome: z.enum(["added", "unchanged"]) }),
    handler: async ({ fileName, contentBase64 }, { span }) => {
      const refuse = (error: string) => {
        span.setAttribute("northstar.cover_letter.outcome", error);
        return { ok: false as const, status: 400 as const, error };
      };
      const name = uploadName(fileName);
      if (name === null) return refuse("file_name");
      // A PDF only: stored_file takes nothing else, and a form's cover letter field takes a file.
      if (!name.toLowerCase().endsWith(".pdf")) return refuse("file_type");
      if (!isBase64(contentBase64)) return refuse("file_type");
      const size = decodedSize(contentBase64);
      if (size === 0) return refuse("empty");
      if (size > MAX_LETTER_BYTES) return refuse("too_large");
      const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
      if (!looksLike("pdf", bytes)) return refuse("file_type");
      try {
        const { saved } = await ports.save(bytes);
        const outcome = saved ? "added" : "unchanged";
        span.setAttribute("northstar.cover_letter.outcome", outcome);
        return { ok: true, body: { outcome } };
      } catch (error) {
        // The error's class only: never a message that could quote the bytes.
        if (error instanceof Error) span.setAttribute("northstar.cover_letter.error", error.name);
        return unavailable;
      }
    },
  });

  const remove = endpoint({
    method: "POST",
    path: "/profile/cover-letter/remove",
    auth: "session",
    input: z.object({}),
    output: z.object({ removed: z.boolean() }),
    handler: async () => {
      try {
        return { ok: true, body: await ports.remove() };
      } catch {
        return unavailable;
      }
    },
  });

  const offer = endpoint({
    method: "GET",
    path: "/profile/cover-letter/offer",
    auth: "session",
    input: z.object({}),
    output: z.object({ show: z.boolean() }),
    handler: async () => {
      try {
        return ports.offer ? { ok: true, body: { show: await ports.offer() } } : unavailable;
      } catch {
        return unavailable;
      }
    },
  });
  const dismiss = endpoint({
    method: "POST",
    path: "/profile/cover-letter/offer/dismiss",
    auth: "session",
    input: z.object({}),
    output: z.object({ dismissed: z.boolean() }),
    handler: async () => {
      if (!ports.dismiss) return unavailable;
      try {
        await ports.dismiss();
        return { ok: true, body: { dismissed: true } };
      } catch {
        return unavailable;
      }
    },
  });
  return [read, save, remove, offer, dismiss];
}
