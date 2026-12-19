// "Help with applications that stopped" on Status (NS-550 slice 2, ADR-0089): one button that
// downloads the failure-evidence file from the API's POST /evidence/export, for whoever is helping
// Paul find out why applications stop. The file holds codes, counts, hashes and times only; the
// page never shows its contents, keeps no copy and never puts it in storage.

import { isTimeout, TIMED_OUT_MESSAGE } from "./client-fetch";
import { REACH_FAILED } from "./plain-words";

export const EVIDENCE_TITLE = "Help with applications that stopped";

export const EVIDENCE_INTRO = [
  "If someone is helping you work out why applications stop, give them this file.",
  "It says where each one stopped and why, in short codes.",
  "It never holds your answers, your files, links or pictures of a job site.",
  "Northstar keeps no copy, only a line in your activity saying you got one.",
  "The file is yours to share or delete.",
] as const;

export const EVIDENCE_BUTTON = "Download failure evidence";
export const EVIDENCE_BUSY = "Making the file…";

// The bundle's own format name (packages/funnel's EVIDENCE_FORMAT): anything else isn't saved.
const FORMAT = "northstar.failure-evidence/1";

// The file's name, from the browser's own clock: `northstar-failure-evidence-2026-12-19.json`.
export function evidenceFileName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `northstar-failure-evidence-${day}.json`;
}

export type EvidenceResult =
  | { ok: true; text: string; items: number; days: number }
  | { ok: false; message: string };

const SIGNED_OUT = "You've been signed out. Sign in again.";
const NOT_NOW = "The file can't be made right now. Nothing is lost. Try again in a minute.";

// Asks the API for the file and checks it is the evidence bundle before anything is saved. The
// text saved is the API's answer exactly as sent, so its hash still checks out.
export async function fetchEvidence(
  post: (path: string, init: RequestInit) => Promise<Response>,
): Promise<EvidenceResult> {
  const res = await post("/api/evidence/export", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (res.status === 401) return { ok: false, message: SIGNED_OUT };
  if (!res.ok) return { ok: false, message: NOT_NOW };
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, message: NOT_NOW };
  }
  const b = body as { format?: unknown; items?: unknown; window?: { days?: unknown } } | null;
  if (
    b === null ||
    b.format !== FORMAT ||
    !Array.isArray(b.items) ||
    typeof b.window?.days !== "number"
  ) {
    return { ok: false, message: NOT_NOW };
  }
  return { ok: true, text, items: b.items.length, days: b.window.days };
}

// What the page says when the request threw: a timed-out POST may still have written its activity
// line, so it says it may have gone through (TIMED_OUT_MESSAGE); anything else couldn't reach it.
export function evidenceErrorWords(caught: unknown): string {
  return isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED;
}

// What the page says once the file is saved.
export function evidenceSavedWords(items: number, days: number): string {
  if (items === 0) return `Saved. No application stopped in the last ${days} days.`;
  if (items === 1) return `Saved. It covers 1 application from the last ${days} days.`;
  return `Saved. It covers ${items} applications from the last ${days} days.`;
}
