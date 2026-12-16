import type { ProfileSettingView, SettingRefusal } from "@northstar/db";
import { isWorkCountry } from "@northstar/domain";
import {
  FACTUAL_FIELDS,
  type FactualField,
  parseQualifier,
  parseSettingValue,
  QUALIFIED_FIELDS,
} from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Answers for application forms" on Settings (NS-298 slice 4, ANS-001): Paul's answers to the
// factual questions forms ask (whether he may work in a country, whether he needs a sponsor, years
// with a skill, …). Session only, and every change is Paul's. Each value is checked by
// `parseSettingValue` (and a country, skill or company by `parseQualifier`), the same checks as
// `profile settings set`, then stored through `setProfileSetting`. Nothing is ever defaulted.
// bin.ts wires packages/db, tests fake it.

export type AnswerPorts = {
  read: () => Promise<ProfileSettingView[]>;
  save: (
    field: FactualField,
    value: string,
    qualifier: string | undefined,
  ) => Promise<
    | { ok: true; value: { saved: boolean; matched?: number; started?: number } }
    | { ok: false; error: SettingRefusal }
  >;
};

const Field = z.enum(FACTUAL_FIELDS);
const AnswerView = z.object({ field: Field, qualifier: z.string(), value: z.string() });

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
// A refusal names what to fix by a fixed code, never the value.
const invalid = (code: string) => ({ ok: false, status: 400, error: `invalid:${code}` }) as const;

export function answerEndpoints(ports: AnswerPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/settings/answers",
    auth: "session",
    input: z.object({}),
    output: z.object({ answers: z.array(AnswerView) }),
    handler: async () => {
      let settings: ProfileSettingView[];
      try {
        settings = await ports.read();
      } catch {
        return unavailable;
      }
      // Only the fields this page knows; the order is the store's (field, then qualifier).
      const answers = settings.flatMap((s) => {
        const field = Field.safeParse(s.field);
        return field.success ? [{ field: field.data, qualifier: s.qualifier, value: s.value }] : [];
      });
      return { ok: true, body: { answers } };
    },
  });

  const set = endpoint({
    method: "POST",
    path: "/settings/answers",
    auth: "session",
    // The answer as typed; a country, skill or company only for the fields keyed by one.
    input: z.object({ field: Field, value: z.string().max(1000), qualifier: z.string().max(1000) }),
    output: z.object({
      saved: z.boolean(),
      matched: z.number().int().nonnegative().optional(),
      started: z.number().int().nonnegative().optional(),
    }),
    handler: async ({ field, value, qualifier }) => {
      const keyed = QUALIFIED_FIELDS.has(field);
      let key: string | undefined;
      if (keyed) {
        const parsed = parseQualifier(qualifier);
        if (parsed === null) return invalid("qualifier");
        if (
          ["work_authorization", "needs_sponsorship_now", "needs_sponsorship_future"].includes(
            field,
          ) &&
          !isWorkCountry(parsed)
        )
          return invalid("qualifier");
        key = parsed;
      } else if (qualifier.trim() !== "") return invalid("qualifier_not_allowed");
      const parsed = parseSettingValue(field, value);
      // The check's own code (`not_yes_no`, `not_whole_years`, …): the page words each one.
      if (!parsed.ok) return invalid(parsed.error);
      let result: Awaited<ReturnType<AnswerPorts["save"]>>;
      try {
        result = await ports.save(field, parsed.value, key);
      } catch {
        return unavailable;
      }
      if (!result.ok) return invalid(result.error.reason);
      return { ok: true, body: result.value };
    },
  });

  return [list, set];
}
