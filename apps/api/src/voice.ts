import type { VoiceMeasures } from "@northstar/db";
import { MAX_SAMPLES, measureVoice, sampleProblem } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// How Paul writes, in the app (NS-324 slice 3, ANS-007), behind his session. What `profile voice
// --save <files>` and `profile voice review` do from the terminal, with the command's own code:
// `measureVoice` (plain code, no model) and the voice write path, which checks a review decides
// every phrase of its version once. The samples are read in memory and never stored, logged or
// put in an error or span; a refusal names a sample by its place only. Phrases are short pieces
// of Paul's writing: they are shown back to him and never go into an error or span.

type Newest = {
  version: number;
  phrases: string[];
  reviewed: boolean;
  measures: VoiceMeasures;
  kept: string[] | null;
};

export type VoicePorts = {
  newest: () => Promise<Newest | null>;
  save: (measures: VoiceMeasures) => Promise<{ version: number }>;
  // packages/db's Result: only `ok` is read.
  review: (input: {
    version: number;
    keep: string[];
    drop: string[];
  }) => Promise<{ ok: true } | { ok: false; error: { kind: string } }>;
};

// A sample is an email or post; measureVoice caps it at 5,000 words, which is about 35,000
// characters. This cap only bounds the body: the word cap is the rule.
const MAX_SAMPLE_CHARS = 60_000;
// Ten samples at the cap, with room for multi-byte letters.
const MAX_BODY_BYTES = 2 * 1024 * 1024;
// The voice tables' own limits: at most 50 phrases a version, 80 characters each.
const Phrase = z.string().min(1).max(80);
const Phrases = z.array(Phrase).max(50);

const Measures = z.object({
  samples: z.number(),
  words: z.number(),
  sentenceWords: z.number(),
  contractionsPer100: z.number(),
  iPer100: z.number(),
  wePer100: z.number(),
  exclamationShare: z.number(),
  phrases: z.array(z.string()),
});

const View = z.object({
  // Null before the first measured version.
  newest: z
    .object({
      version: z.number(),
      reviewed: z.boolean(),
      measures: Measures,
      // The phrases Paul's newest review of this version kept, or null before he reviewed it.
      kept: z.array(z.string()).nullable(),
    })
    .nullable(),
});

export function voiceEndpoints(ports: VoicePorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/voice",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async (_input, { span }) => {
      try {
        const newest = await ports.newest();
        return {
          ok: true,
          body: {
            newest:
              newest === null
                ? null
                : {
                    version: newest.version,
                    reviewed: newest.reviewed,
                    measures: newest.measures,
                    kept: newest.kept,
                  },
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote a phrase.
        span.setAttribute("voice.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const measure = endpoint({
    method: "POST",
    path: "/profile/voice/samples",
    auth: "session",
    maxBodyBytes: MAX_BODY_BYTES,
    input: z.object({
      // One more than allowed still parses, so too many is worded like too few.
      samples: z.array(z.string().max(MAX_SAMPLE_CHARS)).max(MAX_SAMPLES + 1),
    }),
    output: z.object({ version: z.number(), phrases: z.number() }),
    handler: async ({ samples }, { span }) => {
      // The command's own rules: 5 to 10 samples, each with words and at most 5,000 of them.
      const problem = sampleProblem(samples);
      if (problem !== null) {
        return {
          ok: false,
          status: 400,
          error:
            problem.code === "count"
              ? "invalid:count"
              : `invalid:${problem.code}:${problem.sample}`,
        };
      }
      const measured = measureVoice(samples);
      // sampleProblem passed, so this holds; kept so a future rule can't store a bad version.
      if (!measured.ok) return { ok: false, status: 400, error: "invalid:count" };
      try {
        // Measuring from the page is Paul's click, as `--save` is his flag.
        const { version } = await ports.save(measured.profile);
        span.setAttribute("voice.samples", measured.profile.samples);
        return { ok: true, body: { version, phrases: measured.profile.phrases.length } };
      } catch (error) {
        span.setAttribute("voice.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const review = endpoint({
    method: "POST",
    path: "/profile/voice/review",
    auth: "session",
    input: z.object({ version: z.number().int().positive(), keep: Phrases, drop: Phrases }),
    output: z.object({ status: z.literal("reviewed") }),
    handler: async ({ version, keep, drop }, { span }) => {
      try {
        const result = await ports.review({ version, keep, drop });
        // A newer version was measured meanwhile, or the phrases don't match its own: the page
        // reloads and Paul decides again, as `profile voice review` says to.
        if (!result.ok) return { ok: false, status: 409, error: "changed" };
        return { ok: true, body: { status: "reviewed" as const } };
      } catch (error) {
        span.setAttribute("voice.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, measure, review];
}
