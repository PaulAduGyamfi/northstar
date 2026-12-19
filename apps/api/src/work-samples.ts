import type { changeWorkSample, readWorkSamples } from "@northstar/db";
import { detectSkills, WorkSample } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import {
  decodedSize,
  isBase64,
  looksLike,
  MAX_RESUME_BYTES,
  type ResumeUploadPorts,
  uploadName,
} from "./resume-upload.js";

const path = "/growth/work-samples";
const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
const unreadable = { ok: false, status: 400, error: "unreadable" } as const;
const tooLarge = { ok: false, status: 400, error: "too_large" } as const;
const MAX_BASE64 = Math.ceil(MAX_RESUME_BYTES / 3) * 4;
const MAX_TEXT = 200_000;

// A local preview only. Reuse the bounded document reader without importing a résumé,
// keeping a file or passing its text to a model. Saving a sample is a separate request.
function skillPreview(readText: ResumeUploadPorts["readText"]) {
  return endpoint({
    method: "POST",
    path: `${path}/skills`,
    auth: "session",
    maxBodyBytes: MAX_BASE64 + 4096,
    input: z.union([
      z.strictObject({ text: z.string().max(300).trim().min(1) }),
      z.strictObject({
        fileName: z.string().min(1).max(255),
        contentBase64: z.string().min(1).max(MAX_BASE64),
      }),
    ]),
    output: z.object({ skills: z.array(z.string().min(1).max(50)).max(32) }),
    handler: async (input) => {
      let text: string;
      if ("text" in input) {
        text = input.text;
      } else {
        const extension = /\.(pdf|docx|txt|md)$/i
          .exec(uploadName(input.fileName) ?? "")?.[1]
          ?.toLowerCase();
        if (!extension || !isBase64(input.contentBase64)) return unreadable;
        if (decodedSize(input.contentBase64) > MAX_RESUME_BYTES) return tooLarge;
        const bytes = new Uint8Array(Buffer.from(input.contentBase64, "base64"));
        if (!looksLike(extension === "pdf" || extension === "docx" ? extension : "text", bytes))
          return unreadable;
        try {
          text = await readText(`sample.${extension}`, bytes);
        } catch {
          return unreadable;
        }
        if (text.length > MAX_TEXT) return tooLarge;
        if (!text.trim()) return unreadable;
      }
      const skills = detectSkills(text)
        .filter((s) => s.length <= 50 && !s.includes(","))
        .slice(0, 32);
      return { ok: true, body: { skills } };
    },
  });
}

export function workSampleEndpoints(ports: {
  list: () => ReturnType<typeof readWorkSamples>;
  change: (input: Parameters<typeof changeWorkSample>[2]) => ReturnType<typeof changeWorkSample>;
  refresh: () => Promise<boolean>;
  readText: ResumeUploadPorts["readText"];
}): AnyEndpoint[] {
  return [
    skillPreview(ports.readText),
    endpoint({
      method: "GET",
      path,
      auth: "session",
      input: z.object({}),
      output: z.object({ items: z.array(z.object({ id: z.uuid(), sample: WorkSample })).max(50) }),
      handler: async () => {
        try {
          return { ok: true, body: { items: await ports.list() } };
        } catch {
          return unavailable;
        }
      },
    }),
    endpoint({
      method: "POST",
      path,
      auth: "session",
      input: z.discriminatedUnion("action", [
        z.strictObject({ action: z.literal("add"), requestId: z.uuid(), sample: WorkSample }),
        z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
      ]),
      output: z.object({ changed: z.boolean(), careerDnaLater: z.boolean() }),
      handler: async (input) => {
        try {
          const outcome = await ports.change(input);
          if (outcome === "limit" || outcome === "duplicate" || outcome === "stale")
            return { ok: false, status: 409, error: outcome };
          const refreshed = await ports.refresh().catch(() => false);
          return { ok: true, body: { changed: outcome === "changed", careerDnaLater: !refreshed } };
        } catch {
          return unavailable;
        }
      },
    }),
  ];
}
