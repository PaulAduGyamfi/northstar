import { z } from "zod";
import { apiFetch } from "./client-fetch";
import {
  DocumentInspectionBody,
  dataUrlBase64,
  needsFileReview,
  ResumeResult,
  resumeResultWords,
  type ScanReview,
} from "./resume";

const storageKey = "ns-resume-upload";
const Status = z.discriminatedUnion("state", [
  z.object({ state: z.literal("working") }),
  z.object({ state: z.literal("done"), result: ResumeResult }),
  z.object({
    state: z.literal("failed"),
    status: z.literal(503),
    error: z.enum(["paused", "unavailable"]),
  }),
]);

// A random reference only. The API also requires the session that started the task.
export function rememberUpload(id: string | null) {
  try {
    if (id) sessionStorage.setItem(storageKey, id);
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Private browsing may block storage. In-app navigation still works.
  }
}

export function rememberedUpload(): string | null {
  try {
    const parsed = z.uuid().safeParse(sessionStorage.getItem(storageKey));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function readResumeStatus(id: string) {
  const response = await apiFetch(`/api/profile/resume-status?uploadId=${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  if (response.status === 404 || response.status === 401)
    return { state: "missing", status: response.status } as const;
  if (!response.ok) throw new Error("status");
  return Status.parse(await response.json());
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

type StartResult =
  | { state: "error" | "review"; message: string; scan?: ScanReview }
  | { state: "signedOut" }
  | { state: "poll"; id: string };

export async function startResume(
  file: File,
  reviewed: boolean,
  progress: (words: string) => void,
  review?: ScanReview,
): Promise<StartResult> {
  const contentBase64 = dataUrlBase64(await readAsDataUrl(file));
  if (!contentBase64)
    return { state: "error", message: resumeResultWords(200, { outcome: "unreadable" }) };
  const document = { fileName: file.name, contentBase64 };
  const headers = { "content-type": "application/json" };
  if (!reviewed && !/\.(txt|md)$/i.test(file.name)) {
    progress("Checking your file…");
    const checked = await apiFetch(
      "/api/profile/resume-inspect",
      {
        method: "POST",
        headers,
        body: JSON.stringify(document),
      },
      fetch,
      30000,
    );
    if (checked.status === 401) return { state: "signedOut" };
    const parsed = DocumentInspectionBody.safeParse(await checked.json());
    if (!checked.ok || !parsed.success) {
      return {
        state: "error",
        message: "Could not check this file. Try again.",
      };
    }
    const info = parsed.data;
    if (info.scan && "ticket" in info.scan) {
      return {
        state: "review",
        scan: { text: info.scan.text, ticket: info.scan.ticket, confirmed: false },
        message:
          (info.scan.kind === "mixed" ? "Some pages are scans." : "This looks like a scan.") +
          " Check each line. Look for errors in names, employers, dates and numbers. Corrections change the profile text only. Check your PDF for hidden details. To apply, add a PDF with text you can select.",
      };
    }
    if (info.scan && info.scan.kind !== "digital") {
      const reason = {
        protected: "Unlock this PDF and save a new copy.",
        damaged: "This PDF looks damaged. Export a new copy.",
        limit: "This file exceeded the local reading limit. Choose a smaller or searchable PDF.",
        missing: "Local scan tools are missing. Add a searchable PDF instead.",
        failed: "A page could not be read. Check for blank pages or export a searchable PDF.",
      };
      return {
        state: "error",
        message: `${reason[info.scan.kind]} Your saved profile is unchanged.`,
      };
    }
    if (needsFileReview(file.name, info)) {
      const flags = [
        info.comments && "comments",
        info.hiddenText && "hidden text",
        info.metadata && "file details such as author names",
      ].filter(Boolean);
      return {
        state: "review",
        message: info.checked
          ? `This file may include ${flags.join(", ")}. These can travel with your resume. Choose a clean copy, or add this file after you check it.`
          : "This file has not been checked for hidden content. Check it for comments and private details, then add it.",
      };
    }
  }
  progress("Uploading your resume…");
  const id = crypto.randomUUID();
  rememberUpload(id);
  try {
    const response = await apiFetch("/api/profile/resume-start", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...document, uploadId: id, review }),
    });
    if ([400, 401, 403, 409, 413, 503].includes(response.status)) {
      const body = await response.json().catch(() => null);
      rememberUpload(null);
      if (response.status === 401) return { state: "signedOut" };
      if (body?.error === "review_expired")
        return {
          state: "error",
          message: "This review expired. Remove the selection and choose the PDF again.",
        };
      return {
        state: "error",
        message:
          response.status === 409
            ? "Another resume is being read. Wait for it to finish, then try again."
            : resumeResultWords(response.status, null, body?.error),
      };
    }
  } catch {
    // A lost response doesn't tell us whether the API took the file. Check before retrying.
  }
  return { state: "poll", id };
}
