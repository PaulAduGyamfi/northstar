import { z } from "zod";
import { postingText } from "./career-directions.js";
import { MAX_LETTER_BYTES } from "./cover-letter.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { decodedSize, isBase64, looksLike, uploadName } from "./resume-upload.js";

// The files a job asks for besides the resume and cover letter (#794 item 11, slice B): on an
// application's page Paul sees each upload the job's form asks for, and adds his PDF for one while
// the package is still being made. Session only, and every add is his. The file is checked like
// his cover letter (a .pdf name, a PDF's first bytes, 1 byte to 5 MiB) and stored through
// packages/db's `setApplicationFile`, which checks the field and the status again under the
// application's lock. Labels are the employer's text, shown through `postingText`. The answer is
// a fixed outcome: never the file's name, text or bytes. bin.ts wires packages/db, tests fake it.

const MAX_BASE64_CHARS = Math.ceil(MAX_LETTER_BYTES / 3) * 4;
const FILE_MAX_BODY = MAX_BASE64_CHARS + 4096;

export type FileFieldView = {
  fieldName: string;
  label: string;
  required: boolean;
  added: { byteSize: number; addedAt: Date } | null;
};

export type ApplicationFilePorts = {
  read: (applicationId: string) => Promise<{ open: boolean; fields: FileFieldView[] } | null>;
  save: (input: {
    applicationId: string;
    fieldName: string;
    bytes: Uint8Array;
  }) => Promise<
    { ok: true; saved: boolean } | { ok: false; reason: "not_found" | "not_open" | "no_such_field" }
  >;
};

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function applicationFileEndpoints(ports: ApplicationFilePorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/applications/files",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: z.object({
      open: z.boolean(),
      fields: z.array(
        z.object({
          fieldName: z.string(),
          label: z.string(),
          required: z.boolean(),
          added: z
            .object({ byteSize: z.number().int().positive(), addedAt: z.string() })
            .nullable(),
        }),
      ),
    }),
    handler: async ({ id }) => {
      let view: Awaited<ReturnType<ApplicationFilePorts["read"]>>;
      try {
        view = await ports.read(id);
      } catch {
        return unavailable;
      }
      if (view === null) return { ok: false, status: 404, error: "not_found" };
      return {
        ok: true,
        body: {
          open: view.open,
          fields: view.fields.map((f) => ({
            fieldName: f.fieldName,
            // A label with nothing left to show reads as a plain word.
            label: postingText(f.label) || "A file the job asks for",
            required: f.required,
            added:
              f.added === null
                ? null
                : { byteSize: f.added.byteSize, addedAt: f.added.addedAt.toISOString() },
          })),
        },
      };
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/applications/files",
    auth: "session",
    maxBodyBytes: FILE_MAX_BODY,
    input: z.object({
      applicationId: z.uuid(),
      fieldName: z.string().min(1).max(200),
      fileName: z.string().min(1).max(255),
      contentBase64: z.string().max(MAX_BASE64_CHARS),
    }),
    output: z.object({ outcome: z.enum(["added", "unchanged"]) }),
    handler: async ({ applicationId, fieldName, fileName, contentBase64 }, { span }) => {
      const refuse = (status: 400 | 404 | 409, error: string) => {
        span.setAttribute("northstar.application_file.outcome", error);
        return { ok: false as const, status, error };
      };
      const name = uploadName(fileName);
      if (name === null) return refuse(400, "file_name");
      // A PDF only: stored_file takes nothing else.
      if (!name.toLowerCase().endsWith(".pdf")) return refuse(400, "file_type");
      if (!isBase64(contentBase64)) return refuse(400, "file_type");
      const size = decodedSize(contentBase64);
      if (size === 0) return refuse(400, "empty");
      if (size > MAX_LETTER_BYTES) return refuse(400, "too_large");
      const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
      if (!looksLike("pdf", bytes)) return refuse(400, "file_type");
      try {
        const r = await ports.save({ applicationId, fieldName, bytes });
        if (!r.ok) return refuse(r.reason === "not_found" ? 404 : 409, r.reason);
        const outcome = r.saved ? "added" : "unchanged";
        span.setAttribute("northstar.application_file.outcome", outcome);
        return { ok: true, body: { outcome } };
      } catch (error) {
        // The error's class only: never a message that could quote the bytes.
        if (error instanceof Error) {
          span.setAttribute("northstar.application_file.error", error.name);
        }
        return unavailable;
      }
    },
  });

  return [read, save];
}
