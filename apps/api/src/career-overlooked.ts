import type { OverlookedStrength } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Strengths the resume doesn't mention yet (NS-130 slice 15, DNA-005, detection only): for each
// scored dimension of the newest Career DNA report, how many lines backing it come from Paul's
// LinkedIn export or personal site and aren't on his current resume. Read-only, behind his
// session. Counts only: never an atom id or a line (the page shows scores and counts). bin.ts
// wires the readers and `overlookedStrengths` (packages/profile); tests fake them.

export type OverlookedPorts = {
  // The newest report's strengths not on the resume, in report order; [] with no report.
  strengths: () => Promise<OverlookedStrength[]>;
  // The current rubric's name for a dimension key, or null when it no longer has that dimension.
  labelOf: (key: string) => string | null;
};

export function careerOverlookedEndpoints(ports: OverlookedPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/career-dna/overlooked",
    auth: "session",
    input: z.object({}),
    output: z.object({
      strengths: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          band: z.enum(["low", "medium", "high"]),
          linkedin: z.number().int().nonnegative(),
          site: z.number().int().nonnegative(),
        }),
      ),
    }),
    handler: async () => {
      let found: OverlookedStrength[];
      try {
        found = await ports.strengths();
      } catch {
        // Postgres down: the page says this can't be read, never that the resume covers it all.
        return { ok: false, status: 503, error: "unavailable" };
      }
      // Field by field, and only dimensions the rubric still names (the page shows no codes).
      const strengths = found.flatMap((s) => {
        const label = ports.labelOf(s.key);
        // The band check repeats overlookedStrengths' own, narrowing the type for the answer.
        if (label === null || s.band === "not_enough") return [];
        return [{ key: s.key, label, band: s.band, linkedin: s.linkedin, site: s.site }];
      });
      return { ok: true, body: { strengths } };
    },
  });
  return [read];
}
