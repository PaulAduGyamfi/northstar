import type { OutreachDraftInput, OutreachRefusal, RequestResult } from "@northstar/db";
import type { OutreachPackage } from "@northstar/domain";
import {
  type EvidenceItem,
  type OutreachRequest,
  type OutreachResult,
  outreachText,
  plainPart,
} from "@northstar/profile";

// Drafting a note to one person Paul picked (NS-538 slice 4b-3, OUT-004, ADR-0085), on his press
// only. Code decides: the route drafts, its check keeps only a note whose every claim cites his
// stories or atoms, code builds the subject and the envelope, and the note is filed with the Gate
// for his approval (never rule-approved, never sent). The route stays off until Paul records it
// (OUTREACH_DRAFT, ADR-0016 item 8). Nothing here logs: the outcome is a fixed code.

// The most cites an OutreachPackage holds.
const MAX_CITES = 10;

export type DraftNotePorts = {
  input: (targetId: string) => Promise<OutreachDraftInput | null>;
  // Paul's approved stories and atoms, his voice guide and the phrases he avoids.
  evidence: () => Promise<{ items: EvidenceItem[]; voiceGuide: string; avoid: string[] }>;
  // draftOutreach through the API's gateway. Throws HeldBack while paused or over the spend cap.
  draft: (request: OutreachRequest) => Promise<OutreachResult>;
  file: (
    note: OutreachPackage,
  ) => Promise<
    { ok: true; value: RequestResult & { stored: boolean } } | { ok: false; error: OutreachRefusal }
  >;
};

export type DraftNoteOutcome =
  | { kind: "filed"; requestId: string }
  | { kind: "not_found" }
  | { kind: "opted_out" }
  | { kind: "ended" }
  | { kind: "off" }
  // Nothing in Paul's stories or lines to offer as a proof point (OUT-004).
  | { kind: "no_evidence" }
  // The model refused, or its draft failed the check: nothing is filed.
  | { kind: "not_drafted" }
  | { kind: "daily_limit" }
  // A note to this person already waits for Paul (the Gate's one open request per person).
  | { kind: "already_waiting" };

// The subject is code's, never the model's: the job's title only when plain (plainPart).
export function noteSubject(title: string | null): string {
  const plain = title === null ? null : plainPart(title);
  return plain === null ? "About a role on your team" : `About the ${plain} role`;
}

export async function draftNote(
  ports: DraftNotePorts,
  targetId: string,
): Promise<DraftNoteOutcome> {
  const input = await ports.input(targetId);
  if (input === null) return { kind: "not_found" };
  // Checked again when filed, under the candidate's lock; asked first so no model call is spent.
  if (input.optedOut) return { kind: "opted_out" };
  if (input.ended) return { kind: "ended" };
  if (input.dayFull) return { kind: "daily_limit" };
  const evidence = await ports.evidence();
  const result = await ports.draft({
    target: {
      firstName: input.firstName.trim() === "" ? null : input.firstName,
      role: input.role,
      knownFrom: input.knownFrom,
    },
    job: { title: input.title ?? "", company: input.company ?? "" },
    posting: input.posting,
    voiceGuide: evidence.voiceGuide,
    avoid: evidence.avoid,
    items: evidence.items,
  });
  if (result.kind === "off") return { kind: "off" };
  if (result.kind === "no_evidence") return { kind: "no_evidence" };
  if (result.kind === "needs_human") return { kind: "not_drafted" };
  // The ids the note itself cites, once each, in order. More than the envelope holds is never cut
  // short (a claim would lose its cite): nothing is filed.
  const cites = [...new Set(result.draft.sentences.flatMap((s) => s.cites.map((c) => c.id)))];
  if (cites.length > MAX_CITES) return { kind: "not_drafted" };
  const filed = await ports.file({
    targetId: input.targetId,
    to: input.email,
    subject: noteSubject(input.title),
    body: outreachText(result.draft),
    cites,
  });
  if (filed.ok) return { kind: "filed", requestId: filed.value.requestId };
  switch (filed.error.kind) {
    case "TargetNotFound":
      return { kind: "not_found" };
    case "OptedOut":
      return { kind: "opted_out" };
    case "DailyLimit":
      return { kind: "daily_limit" };
    case "ApplicationEnded":
      return { kind: "ended" };
    case "SubjectAlreadyRequested":
      return { kind: "already_waiting" };
    default:
      // A note code built that the Gate or the envelope's check refused: nothing filed.
      return { kind: "not_drafted" };
  }
}
