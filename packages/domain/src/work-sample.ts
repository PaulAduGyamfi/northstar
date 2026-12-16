import { z } from "zod";
import { normalizeArtifactUrl } from "./ai-project.js";
import { githubRepository } from "./github-project.js";

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const kind = z.enum([
  "portfolio",
  "case_study",
  "certification",
  "writing",
  "sample",
  "commit",
  "pull",
]);

// The link is a citation only. Do not keep credentials, signed query strings or fragments.
function source(raw: string, type: z.infer<typeof kind>): string | null {
  const normalized = normalizeArtifactUrl(raw);
  if (!normalized || /[?#\\]/.test(raw)) return null;
  const url = new URL(normalized);
  if (url.username || url.password) return null;
  if (type !== "commit" && type !== "pull") return normalized;
  const repo = githubRepository(normalized);
  const match = /^\/[^/]+\/[^/]+\/(commit|pull)\/([^/]+)\/?$/.exec(url.pathname);
  if (!repo || !match || match[1] !== type) return null;
  const ref = match[2] ?? "";
  if (!(type === "commit" ? /^[0-9a-f]{40}$/i : /^[1-9]\d{0,11}$/).test(ref)) return null;
  return `${repo.url}/${type}/${ref.toLowerCase()}`;
}

export const WorkSample = z
  .strictObject({
    kind,
    title: line(100),
    contribution: line(300),
    skills: z.array(line(50)).max(8),
    url: line(500).nullable(),
  })
  .transform((value, ctx) => {
    const url = value.url && source(value.url, value.kind);
    if (!url && (value.url || value.kind === "commit" || value.kind === "pull")) {
      ctx.addIssue({ code: "custom", message: "Invalid work sample source", path: ["url"] });
      return z.NEVER;
    }
    return { ...value, url, skills: [...new Set(value.skills)] };
  });
export type WorkSample = z.infer<typeof WorkSample>;
