import { isWorkCountry } from "@northstar/domain";
import { z } from "zod";
import { endpoint } from "./endpoint.js";

// One confirmation, one commit and one pass over the waiting jobs, even when all
// three eligibility answers change. Do not treat an omitted answer as "no".
const answer = z.enum(["yes", "no"]).optional();
const Input = z.strictObject({
  country: z.string().trim().max(100),
  answers: z
    .strictObject({
      work_authorization: answer,
      needs_sponsorship_now: answer,
      needs_sponsorship_future: answer,
    })
    .refine((values) => Object.values(values).some((v) => v !== undefined)),
});
type EligibilityPorts = {
  save: (input: z.infer<typeof Input>) => Promise<boolean>;
  pickup: (country: string, fields: string[]) => Promise<{ matched: number; started: number }>;
};

export function eligibilityEndpoint(ports: EligibilityPorts) {
  return endpoint({
    method: "POST",
    path: "/settings/eligibility",
    auth: "session",
    input: Input,
    output: z.object({
      saved: z.boolean(),
      matched: z.number().int().nonnegative().optional(),
      started: z.number().int().nonnegative().optional(),
    }),
    handler: async (input) => {
      if (!isWorkCountry(input.country) || /\p{Cc}/u.test(input.country))
        return { ok: false, status: 400, error: "invalid_country" };
      let saved: boolean;
      try {
        saved = await ports.save(input);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // The normal worker also observes the durable profile event. Never invite a
      // duplicate write if only the immediate queue wake failed.
      if (!saved) return { ok: true, body: { saved } };
      try {
        return {
          ok: true,
          body: { saved, ...(await ports.pickup(input.country, Object.keys(input.answers))) },
        };
      } catch {
        return { ok: true, body: { saved } };
      }
    },
  });
}
