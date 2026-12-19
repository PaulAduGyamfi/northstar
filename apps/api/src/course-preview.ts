import { academicLines } from "@northstar/evidence";
import { pdfToText, scanResume } from "@northstar/profile";
import { z } from "zod";
import { endpoint } from "./endpoint.js";
import { decodedSize, isBase64, looksLike, MAX_RESUME_BYTES } from "./resume-upload.js";

const limit = Math.ceil(MAX_RESUME_BYTES / 3) * 4;
const invalid = { ok: false, status: 400, error: "unreadable" } as const;

// No persistence or AI ports. Treat every match as an editable proposal.
export function coursePreview(
  scan: typeof scanResume = scanResume,
  read: typeof pdfToText = pdfToText,
) {
  return endpoint({
    method: "POST",
    path: "/growth/course-preview",
    auth: "session",
    maxBodyBytes: limit + 1024,
    input: z.strictObject({ contentBase64: z.string().min(1).max(limit) }),
    output: z.object({
      scanned: z.boolean(),
      courses: z
        .array(
          z.object({
            title: z.string(),
            code: z.string().optional(),
            project: z.string().optional(),
          }),
        )
        .max(40),
    }),
    handler: async ({ contentBase64 }) => {
      if (!isBase64(contentBase64) || decodedSize(contentBase64) > MAX_RESUME_BYTES) return invalid;
      const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
      if (!looksLike("pdf", bytes)) return invalid;
      try {
        const result = await scan(bytes);
        if (result.kind === "limit") return { ok: false, status: 400, error: "too_large" };
        if (result.kind === "protected") return { ok: false, status: 400, error: "protected" };
        if (result.kind === "missing") return { ok: false, status: 400, error: "missing_reader" };
        if (result.kind !== "digital" && !("text" in result)) return invalid;
        const courses = academicLines("text" in result ? result.text : await read(bytes));
        return { ok: true, body: { scanned: result.kind !== "digital", courses } };
      } catch {
        return invalid;
      }
    },
  });
}
