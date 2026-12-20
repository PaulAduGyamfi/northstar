import { createHash } from "node:crypto";
import type { changeLearning, EvidenceChange, learningHistory } from "@northstar/db";
import {
  academicItem,
  courseEntry,
  courseProgress,
  type Family,
  families,
  familyCoverage,
  linkedInExport,
  progress,
  proposal,
  skillList,
  skillsIn,
  snapshot,
  strongest,
} from "@northstar/evidence";
import type { LlmGateway } from "@northstar/llm";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { topicSuggestions } from "./learning-skills.js";
import type { publicBadges } from "./public-badges.js";

const base = "/growth/evidence";
const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
const invalid = { ok: false, status: 400, error: "invalid_evidence" } as const;
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("academic"), course: courseEntry, skills: skillList }),
  z.strictObject({
    action: z.literal("badge"),
    url: z.string().max(350),
    verifyMailbox: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("export"),
    file: z.string().max(50),
    csv: z.string().max(1048576),
  }),
  z.strictObject({ action: z.literal("review"), id: z.uuid(), skills: skillList }),
  z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
]);
type Ports = {
  list: () => ReturnType<typeof learningHistory>;
  change: (action: EvidenceChange) => ReturnType<typeof changeLearning>;
  badges: (url: string, verifyMailbox: boolean) => ReturnType<ReturnType<typeof publicBadges>>;
  refresh: () => Promise<boolean>;
  llm?: LlmGateway;
};
const output = z.object({ changed: z.boolean(), skipped: z.number(), later: z.boolean() });
export function learningEndpoints(ports: Ports): AnyEndpoint[] {
  async function save(change: EvidenceChange, skipped = 0) {
    try {
      const result = await ports.change(change);
      if (result === "limit" || result === "stale")
        return { ok: false, status: 409, error: result } as const;
      const changed = result === "changed";
      const later = changed && !(await ports.refresh().catch(() => false));
      return { ok: true, body: { changed, skipped, later } } as const;
    } catch {
      return unavailable;
    }
  }
  return [
    endpoint({
      method: "GET",
      path: base,
      auth: "session",
      input: z.object({}),
      output: z.object({
        coverage: z.array(
          z.object({
            family: z.string(),
            score: z.number(),
            matched: z.number(),
            total: z.number(),
            missing: z.array(z.string()),
          }),
        ),
        items: z.array(z.object({ id: z.uuid(), body: snapshot })),
        support: z.array(
          z.object({
            skill: z.string(),
            tier: z.string(),
            weight: z.number(),
            contentHash: z.string(),
          }),
        ),
      }),
      handler: async () => {
        try {
          const items = await ports.list();
          const support = strongest(
            items.map((i) => i.body),
            items[0]?.body.candidateId ?? "",
            new Date().toISOString().slice(0, 10),
          );
          const coverage = (Object.keys(families) as Family[]).map((family) => {
            const terms = familyCoverage(family, support);
            const missing = terms.filter((t) => !t.support).map((t) => t.skill);
            const score = Math.round(
              terms.reduce((sum, t) => sum + (t.support?.weight ?? 0), 0) / terms.length,
            );
            return {
              family,
              score,
              matched: terms.length - missing.length,
              total: terms.length,
              missing,
            };
          });
          return { ok: true, body: { items, support, coverage } };
        } catch {
          return unavailable;
        }
      },
    }),
    endpoint({
      method: "POST",
      path: base,
      auth: "session",
      maxBodyBytes: 2200000,
      input,
      output,
      handler: async (data) => {
        try {
          if (data.action === "academic") {
            const c = data.course;
            const id = createHash("sha256")
              .update(JSON.stringify([c.institution, c.program, c.code, c.title, c.term]))
              .digest("hex");
            const p = academicItem(c, id);
            const item = proposal.parse({
              ...p,
              skills: [...new Set([...p.skills, ...data.skills])],
            });
            return save({ action: "propose", items: [{ item, mode: "self_reported" }] });
          }
          if (data.action === "export") {
            const result = linkedInExport(data.file, data.csv);
            if (!result.items.length) return invalid;
            return save(
              {
                action: "propose",
                items: result.items.map((item) => ({ item, mode: "export_imported" })),
              },
              result.skipped,
            );
          }
          if (data.action === "badge") {
            const rows = await ports.badges(data.url, data.verifyMailbox).catch(() => null);
            if (!rows) return unavailable;
            if (!rows.length) return { ok: false, status: 422, error: "no_public_badge" };
            const items = rows.map(({ item, mode }) =>
              item.skills.length
                ? { item, mode }
                : {
                    item: { ...item, skills: skillsIn(item.title) },
                    mode: "public_record" as const,
                  },
            );
            return save({ action: "propose", items, checkedOwnership: data.verifyMailbox });
          }
          return save(data);
        } catch {
          return invalid;
        }
      },
    }),
    endpoint({
      method: "POST",
      path: base + "/topic",
      auth: "session",
      input: z.strictObject({
        topic: z.string().trim().min(1).max(64),
        kind: z.enum(["academic", "module"]),
        allowModel: z.literal(true),
      }),
      output: z.object({ skills: skillList }),
      handler: async (data) => ({
        ok: true,
        body: { skills: await topicSuggestions(data.kind, data.topic, ports.llm) },
      }),
    }),
    endpoint({
      method: "POST",
      path: "/growth/course-sync",
      auth: "extension",
      maxBodyBytes: 32768,
      input: progress,
      output,
      handler: async (data) => {
        try {
          return await save({
            action: "propose",
            items: [{ item: courseProgress(data), mode: "active_tab" }],
          });
        } catch {
          return invalid;
        }
      },
    }),
  ];
}
