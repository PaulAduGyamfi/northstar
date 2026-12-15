import { z } from "zod";

// Types and plain-word helpers for tracked Claude Artifacts and AI project links on /grow.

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

export const AiProjectBody = z.object({
  id: z.string(),
  provider: z.enum(AI_PROJECT_PROVIDERS),
  projectUrl: z.string(),
  title: z.string(),
  trackKey: z.string(),
  status: z.enum(AI_PROJECT_STATUSES),
  percent: z.number().int().min(0).max(100),
  completedItems: z.number().int().min(0).nullable(),
  totalItems: z.number().int().min(0).nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiProjectBody = z.infer<typeof AiProjectBody>;

export const AiProjectsBody = z.object({
  projects: z.array(AiProjectBody),
});
export type AiProjectsBody = z.infer<typeof AiProjectsBody>;

export const PROVIDER_WORDS: Record<AiProjectProvider, string> = {
  claude: "Claude artifact",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  v0: "v0",
  bolt: "Bolt",
  lovable: "Lovable",
  replit: "Replit",
  github: "GitHub",
  other: "AI project",
};

export const PROJECT_STATUS_WORDS: Record<AiProjectStatus, string> = {
  active: "In progress",
  paused: "Paused",
  done: "Done",
};

export function projectProgressLine(
  project: Pick<AiProjectBody, "completedItems" | "totalItems" | "percent">,
): string {
  if (project.completedItems !== null && project.totalItems !== null && project.totalItems > 0) {
    const unit = project.totalItems === 1 ? "item" : "items";
    return `${project.completedItems} of ${project.totalItems} ${unit} · ${project.percent}%`;
  }
  if (project.percent > 0) return `${project.percent}% done`;
  return "Waiting for first sync";
}

export function updatedAgoLine(iso: string, now: Date): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "Updated";
  const minutes = Math.max(0, Math.floor((now.getTime() - then) / 60_000));
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) {
    return minutes === 1 ? "Updated 1 minute ago" : `Updated ${minutes} minutes ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "Updated 1 hour ago" : `Updated ${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Updated 1 day ago" : `Updated ${days} days ago`;
}

export function addProjectWords(status: number, syncedFromLink?: boolean): string {
  if (status >= 200 && status < 300) {
    return syncedFromLink
      ? "Project synced."
      : "Link saved. Open it in Chrome once to pull its live name and progress.";
  }
  if (status === 400) return "Paste a full https link first.";
  return "Couldn't save that right now. Try again.";
}

export function syncProjectWords(status: number, syncedFromLink?: boolean): string {
  if (status >= 200 && status < 300) {
    return syncedFromLink ? "Synced." : "Open the link in Chrome to pull its live progress.";
  }
  return "Couldn't sync right now. Try again.";
}

// Only a Claude artifact id can prefill this form. A link never starts a write.
export function claudeProjectFromHash(hash: string): string | null {
  const id = /^#track-claude=([a-zA-Z0-9_-]{1,160})$/.exec(hash)?.[1];
  return id ? `https://claude.ai/artifact/${id}` : null;
}
