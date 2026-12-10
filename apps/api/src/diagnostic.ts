import type { DiagnosticView } from "@northstar/db";
import { DIAGNOSTIC_OUTCOMES, DIAGNOSTIC_STEPS, NEEDS_HUMAN_REASONS } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What the browser saw when Northstar's submission of one application stopped (NS-358, APPLY-006):
// the steps it reached as codes and the last page's screenshot. Behind Paul's session, read-only,
// the candidate's own application only. The screenshot can show what was typed into the form, so
// it goes back only to him, in this answer, and is never logged. bin.ts wires packages/db, tests
// fake it.

export type DiagnosticPorts = {
  // Null when no diagnostic is stored for the application (or it isn't the candidate's).
  read: (applicationId: string) => Promise<DiagnosticView | null>;
};

const DiagnosticAnswer = z.object({
  reason: z.enum(NEEDS_HUMAN_REASONS),
  steps: z.array(
    z.object({ step: z.enum(DIAGNOSTIC_STEPS), outcome: z.enum(DIAGNOSTIC_OUTCOMES) }),
  ),
  capturedAt: z.string(),
  // The PNG's bytes, base64, or null when none was kept.
  screenshotBase64: z.string().nullable(),
  // Whether submit was pressed, or may have been (a press row, NS-389).
  pressed: z.boolean(),
});

export function diagnosticEndpoints(ports: DiagnosticPorts): AnyEndpoint[] {
  const view = endpoint({
    method: "GET",
    path: "/applications/diagnostic",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: DiagnosticAnswer,
    handler: async ({ id }) => {
      let found: DiagnosticView | null;
      try {
        found = await ports.read(id);
      } catch {
        // The store couldn't be read: say so, never "nothing kept".
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_kept" };
      return {
        ok: true,
        body: {
          reason: found.reason,
          // Copied field by field: only the two codes leave.
          steps: found.steps.map((s) => ({ step: s.step, outcome: s.outcome })),
          capturedAt: found.capturedAt.toISOString(),
          screenshotBase64:
            found.screenshotPng === null
              ? null
              : Buffer.from(found.screenshotPng).toString("base64"),
          pressed: found.pressed,
        },
      };
    },
  });
  return [view];
}
