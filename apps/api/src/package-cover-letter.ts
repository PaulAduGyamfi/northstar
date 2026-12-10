import type { PackageCoverLetter } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import type { ReadMarks } from "./read-marks.js";

// The cover letter an application request will send, as the Queue shows it before Paul approves
// (NS-390 slice 2b): his own uploaded PDF, exactly the file the package names by SHA-256. Behind
// his session, read-only. bin.ts wires packages/db, tests fake it.

export type PackageCoverLetterPorts = {
  // Null for a request that isn't the server's candidate's application package.
  read: (requestId: string) => Promise<PackageCoverLetter | null>;
};

const LetterView = z.object({
  // The PDF's bytes, base64, or null when the file isn't stored.
  pdfBase64: z.string().nullable(),
});

export function packageCoverLetterEndpoints(
  ports: PackageCoverLetterPorts,
  // Marks a served letter (NS-390 slice 3): a package sending a letter Northstar drafted is
  // approved only once Paul was shown it. The marks are shared with approvalEndpoints.
  lettersRead?: ReadMarks,
): AnyEndpoint[] {
  const view = endpoint({
    method: "GET",
    path: "/approvals/cover-letter",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: LetterView,
    handler: async ({ requestId }) => {
      let found: PackageCoverLetter | null;
      try {
        found = await ports.read(requestId);
      } catch {
        // The store couldn't be read: say so, never "no such letter".
        return { ok: false, status: 503, error: "unavailable" };
      }
      // No such package, or one that sends no letter: nothing to show.
      if (found === null || found.kind === "none") {
        return { ok: false, status: 404, error: "not_found" };
      }
      // Only a letter that reached the page counts as shown.
      if (found.pdf !== null) lettersRead?.mark(requestId);
      return {
        ok: true,
        body: { pdfBase64: found.pdf === null ? null : Buffer.from(found.pdf).toString("base64") },
      };
    },
  });
  return [view];
}
