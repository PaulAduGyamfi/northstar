import { z } from "zod";

// Tracking Claude Artifacts and other AI-built projects by URL in Grow (GRW-001, GRW-005).
// Pure validation, provider detection, URL normalization, and track key derivation.

export const AI_PROJECT_PROVIDERS = [
  "claude",
  "chatgpt",
  "gemini",
  "v0",
  "bolt",
  "lovable",
  "replit",
  "github",
  "other",
] as const;
export type AiProjectProvider = (typeof AI_PROJECT_PROVIDERS)[number];

export const AI_PROJECT_STATUSES = ["active", "paused", "done"] as const;
export type AiProjectStatus = (typeof AI_PROJECT_STATUSES)[number];

export const AI_PROJECT_PROVIDER_LABELS: Record<AiProjectProvider, string> = {
  claude: "Claude Artifact",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  v0: "v0",
  bolt: "Bolt",
  lovable: "Lovable",
  replit: "Replit",
  github: "GitHub",
  other: "AI project",
};

const NOISE_HASHES = new Set(["#no_universal_links"]);
const PRIVATE_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

export function normalizeArtifactUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname?.includes(".") || PRIVATE_HOST_RE.test(parsed.hostname)) {
    return null;
  }
  if (NOISE_HASHES.has(parsed.hash.toLowerCase())) {
    parsed.hash = "";
  }
  const normalized = parsed.toString();
  return normalized.length <= 500 ? normalized : null;
}

export function detectProjectProvider(rawUrl: string): AiProjectProvider {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    if (host === "claude.ai" || host === "claude.site" || host.endsWith(".claude.ai")) {
      return "claude";
    }
    if (host === "chatgpt.com" || host === "chat.openai.com") return "chatgpt";
    if (host === "gemini.google.com" || host === "aistudio.google.com") return "gemini";
    if (host === "v0.dev" || host === "v0.app") return "v0";
    if (host === "bolt.new") return "bolt";
    if (host === "lovable.dev" || host === "lovable.app") return "lovable";
    if (host === "replit.com" || host === "repl.it") return "replit";
    if (host === "github.com") return "github";
    return "other";
  } catch {
    return "other";
  }
}

export function defaultProjectTitle(url: string, provider: AiProjectProvider): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (provider === "github" && segments.length >= 2) {
      const repo = (segments[1] ?? "").replace(/[-_]+/g, " ").trim();
      if (repo) return repo.slice(0, 120);
    }
    if (provider === "claude") {
      const id = segments.at(-1) ?? "";
      return id ? `Claude Artifact (${id.slice(0, 6)})` : "Claude Artifact";
    }
    const label = AI_PROJECT_PROVIDER_LABELS[provider];
    if (provider !== "other") return `${label} project`;
    const host = parsed.hostname.replace(/^www\./, "");
    return host.slice(0, 120) || "AI project";
  } catch {
    return AI_PROJECT_PROVIDER_LABELS[provider];
  }
}

export function projectTrackKey(title: string, usedKeys: ReadonlySet<string> = new Set()): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const base = `proj-${clean || "ai"}`.slice(0, 40).replace(/-+$/, "") || "proj-ai";
  if (!usedKeys.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!usedKeys.has(candidate)) return candidate;
  }
  return base;
}

const CleanShortText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s), "no control characters");

export const AddAiProjectInput = z.object({
  projectUrl: z
    .string()
    .trim()
    .max(500)
    .refine((u) => normalizeArtifactUrl(u) !== null, "must be a valid HTTPS link"),
  title: CleanShortText(120).optional(),
  notes: CleanShortText(300).optional(),
  percent: z.number().int().min(0).max(100).optional(),
});
export type AddAiProjectInput = z.infer<typeof AddAiProjectInput>;

export const UpdateAiProjectInput = z.object({
  projectId: z.uuid(),
  title: CleanShortText(120).optional(),
  status: z.enum(AI_PROJECT_STATUSES).optional(),
  percent: z.number().int().min(0).max(100).optional(),
  notes: CleanShortText(300).nullable().optional(),
});
export type UpdateAiProjectInput = z.infer<typeof UpdateAiProjectInput>;

export const AiProjectSyncSnapshot = z.object({
  projectUrl: z
    .string()
    .trim()
    .max(500)
    .refine((u) => normalizeArtifactUrl(u) !== null, "must be a valid HTTPS link"),
  title: CleanShortText(120).nullable().optional(),
  completedItems: z.number().int().min(0).max(10_000).nullable().optional(),
  totalItems: z.number().int().min(0).max(10_000).nullable().optional(),
  percent: z.number().int().min(0).max(100).nullable().optional(),
  notes: CleanShortText(300).nullable().optional(),
});
export type AiProjectSyncSnapshot = z.infer<typeof AiProjectSyncSnapshot>;

export function aiProjectCompletion(input: {
  completedItems?: number | null;
  totalItems?: number | null;
  percent?: number | null;
}): { completedItems: number | null; totalItems: number | null; percent: number } {
  const total =
    input.totalItems != null && input.totalItems > 0 ? Math.round(input.totalItems) : null;
  const completed =
    total !== null && input.completedItems != null
      ? Math.min(total, Math.max(0, Math.round(input.completedItems)))
      : null;
  const fromItems =
    total !== null && completed !== null ? Math.round((completed / total) * 100) : null;
  const fromExplicit =
    input.percent != null ? Math.min(100, Math.max(0, Math.round(input.percent))) : null;
  return {
    completedItems: completed,
    totalItems: total,
    percent: fromItems ?? fromExplicit ?? 0,
  };
}
