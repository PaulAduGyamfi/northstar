import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Jobs Paul applies to himself (NS-393 slice 2): Google careers, Deloitte and Apple, which Northstar
// never opens. Two routes behind his session: his "I applied", and the resume he uploads on the
// job site. bin.ts wires packages/db, tests fake it.

export type ByHandPorts = {
  // packages/db's markAppliedByHand: the move, or why not.
  applied: (
    applicationId: string,
  ) => Promise<
    | { ok: true; value: { replayed: boolean } }
    | { ok: false; error: { kind: "NotFound" | "NotWaiting" } }
  >;
  // The job's newest tailored PDF, or null when there is none (or no such application).
  resume: (applicationId: string) => Promise<Uint8Array | null>;
  // The name the file goes out under (`resumeFileName`: "<First>-<Last>-resume.pdf" from Paul's
  // stored contact), the one the Apply Gateway uploads; null with no stored contact.
  fileName: () => Promise<string | null>;
  // NS-522: Paul applied, so a one-click arm for this application ends.
  onApplied?: (applicationId: string) => void;
};

export function byHandEndpoints(ports: ByHandPorts): AnyEndpoint[] {
  const applied = endpoint({
    method: "POST",
    path: "/applications/applied-by-hand",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({ result: z.literal("submitted") }),
    handler: async ({ applicationId }) => {
      let moved: Awaited<ReturnType<ByHandPorts["applied"]>>;
      try {
        moved = await ports.applied(applicationId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (moved.ok) {
        ports.onApplied?.(applicationId);
        return { ok: true, body: { result: "submitted" } };
      }
      // Not waiting for Paul to apply himself: still being prepared, or already moved on.
      if (moved.error.kind === "NotWaiting")
        return { ok: false, status: 409, error: "not_waiting" };
      return { ok: false, status: 404, error: "not_found" };
    },
  });

  const resume = endpoint({
    method: "GET",
    path: "/applications/by-hand-resume",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    // The PDF's bytes, base64, and the name the employer sees it under.
    output: z.object({ pdfBase64: z.string(), fileName: z.string() }),
    handler: async ({ id }) => {
      let pdf: Uint8Array | null;
      let fileName: string | null;
      try {
        [pdf, fileName] = await Promise.all([ports.resume(id), ports.fileName()]);
      } catch {
        // The store couldn't be read: say so, never "no resume".
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (pdf === null) return { ok: false, status: 404, error: "not_found" };
      return {
        ok: true,
        body: {
          pdfBase64: Buffer.from(pdf).toString("base64"),
          // Without stored contact details the employer would see no name: a plain one stands in.
          fileName:
            pdf[0] === 80 && pdf[1] === 75
              ? (fileName ?? "resume.pdf").replace(/\.pdf$/, ".docx")
              : (fileName ?? "resume.pdf"),
        },
      };
    },
  });
  return [applied, resume];
}
