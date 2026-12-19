import type { OfficialPosition, ThesisProfile, ThesisView } from "@northstar/db";
import { KIT_LIMITS, profileKit } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";
import { headlineOf } from "./thesis.js";

// "Your profile kit" (NS-559, VIS-003) on the footprint page: the approved summary as a headline,
// with whether it fits each site, and a short and a long bio from it and the official work history.
// Session only, the signed-in candidate's own. Read only: nothing is stored, drafted or posted.
// The texts are the candidate's words: never in an error, span or log (the span gets the error's
// class only).

export type ProfileKitPorts = {
  // `YYYY-MM`: the month the summary's check counts up to, as on the summary page.
  month: () => string;
  profile: () => Promise<ThesisProfile | null>;
  current: () => Promise<ThesisView | null>;
  positions: () => Promise<OfficialPosition[]>;
};

const KitSite = z.enum(KIT_LIMITS.map((l) => l.site) as [string, ...string[]]);

const Kit = z.discriminatedUnion("ready", [
  z.object({
    ready: z.literal(true),
    headline: z.object({
      text: z.string(),
      fits: z.array(z.object({ site: KitSite, limit: z.number().int(), fits: z.boolean() })),
    }),
    shortBio: z.string(),
    longBio: z.string(),
  }),
  // `none`: no summary saved yet; `stale`: the current resume no longer backs it.
  z.object({ ready: z.literal(false), reason: z.enum(["none", "stale"]) }),
]);

export function profileKitEndpoints(ports: ProfileKitPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/kit",
    auth: "session",
    input: z.object({}),
    output: Kit,
    handler: async (_input, { span }) => {
      try {
        const [profile, current, positions] = await Promise.all([
          ports.profile(),
          ports.current(),
          ports.positions(),
        ]);
        return {
          ok: true,
          body: profileKit(headlineOf(current, profile, ports.month()), positions),
        };
      } catch (error) {
        // The class only: a database error's text can quote the candidate's words.
        span.setAttribute("profile_kit.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
