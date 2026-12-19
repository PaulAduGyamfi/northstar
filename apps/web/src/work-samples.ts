import { z } from "zod";
import { apiFetch } from "./client-fetch";
import { dataUrlBase64, MAX_RESUME_BYTES } from "./resume";

export const SAMPLE_KINDS = {
  sample: "Work sample",
  portfolio: "Portfolio",
  case_study: "Case study",
  certification: "Certification",
  writing: "Writing",
  commit: "GitHub commit",
  pull: "GitHub pull request",
} as const;
export const WorkSamplesBody = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        sample: z.object({
          kind: z.enum(Object.keys(SAMPLE_KINDS) as (keyof typeof SAMPLE_KINDS)[]),
          title: z.string().min(1).max(100),
          contribution: z.string().min(1).max(300),
          skills: z.array(z.string().max(50)).max(8),
          url: z
            .url({ protocol: /^https$/ })
            .max(500)
            .nullable(),
        }),
      }),
    )
    .max(50),
});
export type SampleList = z.infer<typeof WorkSamplesBody>["items"];

export function sampleSkills(value: string) {
  const skills = new Map<string, string>();
  for (const part of value.split(",")) {
    const skill = part.trim();
    if (skill && !skills.has(skill.toLowerCase())) skills.set(skill.toLowerCase(), skill);
  }
  return [...skills.values()];
}

const Preview = z.object({ skills: z.array(z.string().trim().min(1).max(50)).max(32) });
export type SkillPreview = { skills: string[]; message: string };

function readDocument(file: File) {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(dataUrlBase64(String(reader.result)));
    reader.onerror = reader.onabort = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export async function previewSampleSkills(source: File | string): Promise<SkillPreview> {
  const problem = (message: string) => ({ skills: [], message });
  const unavailable = "We couldn’t check for skills. Try again or enter them below.";
  const unreadable = "Try a file with text you can copy, or enter your skills below.";
  try {
    let input: { text: string } | { fileName: string; contentBase64: string };
    if (typeof source === "string") {
      input = { text: source.trim() };
    } else {
      const extension = /\.(pdf|docx|txt|md)$/i.exec(source.name)?.[1]?.toLowerCase();
      if (!extension) return problem("Choose a PDF, DOCX, TXT or Markdown file.");
      if (source.size > MAX_RESUME_BYTES) return problem("Choose a file up to 5 MB.");
      const contentBase64 = await readDocument(source);
      if (!contentBase64) return problem(unreadable);
      input = { fileName: `sample.${extension}`, contentBase64 };
    }
    const response = await apiFetch("/api/growth/work-samples/skills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (response.status === 401) return problem("Sign in again to check for skills.");
    const body = await response.json();
    if (response.status === 413 || body?.error === "too_large")
      return problem("Try a shorter file or enter your skills below.");
    if (body?.error === "unreadable") return problem(unreadable);
    const result = Preview.safeParse(body);
    if (!response.ok || !result.success) return problem(unavailable);
    const { skills } = result.data;
    if (!skills.length) return problem("No skills found. You can type your own below.");
    return {
      skills,
      message: `Skills found in your ${typeof source === "string" ? "note" : "document"}. Select the ones you used and edit them below.`,
    };
  } catch {
    return problem(unavailable);
  }
}

export function sampleError(error?: string) {
  if (error === "duplicate")
    return "You already added this link. Remove the old sample first to replace it.";
  if (error === "limit") return "You have 50 samples. Remove one to make room.";
  if (error === "stale") return "That sample changed. Reload the page and try again.";
  if (error === "invalid_input")
    return "Check your link and text. Use a plain https link with no extra codes or passwords.";
  return "We couldn't confirm that change. Reload the page to check.";
}
