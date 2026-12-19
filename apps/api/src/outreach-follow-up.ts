import type { OutreachRefusal } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Draft a follow-up" (NS-538 slice 4c-3b, OUT-006): on Paul's press, the one follow-up to a person
// he wrote to, filed for his approval in To approve. Fixed words code writes, no model; nothing is
// sent. Session only, the candidate's own. The span carries the outcome code only.

export type OutreachFollowUpPorts = {
  file: (
    targetId: string,
  ) => Promise<{ ok: true; value: { requestId: string } } | { ok: false; error: OutreachRefusal }>;
};

// Each refusal as a status and a fixed code, never a value.
function refusal(kind: OutreachRefusal["kind"]): { status: 404 | 409; error: string } {
  switch (kind) {
    case "TargetNotFound":
      return { status: 404, error: "not_found" };
    case "OptedOut":
      return { status: 409, error: "opted_out" };
    case "ApplicationEnded":
      return { status: 409, error: "ended" };
    case "DailyLimit":
      return { status: 409, error: "daily_limit" };
    case "NoFirstNote":
      return { status: 409, error: "no_first_note" };
    case "TooSoon":
      return { status: 409, error: "too_soon" };
    case "AlreadyFollowedUp":
    case "SubjectAlreadyRequested":
      return { status: 409, error: "already_followed_up" };
    case "CompanyReplied":
      return { status: 409, error: "company_replied" };
    default:
      return { status: 409, error: "not_filed" };
  }
}

export function outreachFollowUpEndpoints(ports: OutreachFollowUpPorts): AnyEndpoint[] {
  return [
    endpoint({
      method: "POST",
      path: "/outreach/follow-up",
      auth: "session",
      input: z.object({ targetId: z.string().uuid() }),
      output: z.object({ requestId: z.string() }),
      handler: async ({ targetId }, { span }) => {
        try {
          const filed = await ports.file(targetId);
          if (filed.ok) {
            span.setAttribute("northstar.outreach.follow_up", "filed");
            return { ok: true, body: { requestId: filed.value.requestId } };
          }
          const r = refusal(filed.error.kind);
          span.setAttribute("northstar.outreach.follow_up", r.error);
          return { ok: false, status: r.status, error: r.error } as const;
        } catch (error) {
          // The error's class only, never its message.
          span.setAttribute(
            "northstar.outreach.follow_up_error",
            error instanceof Error ? error.name : "unknown",
          );
          return { ok: false, status: 503, error: "unavailable" } as const;
        }
      },
    }),
  ];
}
