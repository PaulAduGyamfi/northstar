import { z } from "zod";
import { FRESH_MINUTES } from "./alerts.js";

// A comparison uses anonymous keys assigned by the reviewer across both feeds.
// The reference includes relevant openings missed by both, so coverage can fall below 100%.
const key = z.string().regex(/^[a-z0-9_-]{1,64}$/i);
const timestamp = z.iso
  .datetime({ offset: true })
  .transform((s) => Date.parse(s))
  .pipe(z.number());
const snapshot = z.strictObject({
  asOf: timestamp,
  openings: z.array(
    z.strictObject({ id: key, relevant: z.boolean(), postedAt: timestamp.nullable() }),
  ),
  current: z.array(key),
  candidate: z.array(key),
});

export function sourceCoverage(input: unknown) {
  const parsed = snapshot.safeParse(input);
  if (!parsed.success) throw new Error("Invalid source snapshot");
  const { asOf, openings, current, candidate } = parsed.data;
  const reference = new Map(openings.map((job) => [job.id, job]));
  if (reference.size !== openings.length) throw new Error("Duplicate reference key");

  function matches(ids: Set<string>) {
    let matched = 0;
    let underHour = 0;
    let underDay = 0;
    let unknownAge = 0;
    for (const id of ids) {
      const job = reference.get(id);
      if (!job) throw new Error("Missing reference key");
      if (!job.relevant) continue;
      matched++;
      // Never substitute first seen or promote a future date to a fresh posting.
      if (job.postedAt === null || job.postedAt > asOf) {
        unknownAge++;
        continue;
      }
      const age = asOf - job.postedAt;
      if (age < FRESH_MINUTES * 60_000) underHour++;
      if (age < 86_400_000) underDay++;
    }
    return { matched, underHour, underDay, unknownAge };
  }

  function feed(ids: string[], unique: Set<string>) {
    return {
      rows: ids.length,
      unique: unique.size,
      duplicates: ids.length - unique.size,
      ...matches(unique),
    };
  }

  const seen = new Set(current);
  const other = new Set(candidate);
  const baseline = feed(current, seen);
  const added = matches(new Set([...other].filter((id) => !seen.has(id))));
  return {
    relevant: openings.filter((job) => job.relevant).length,
    current: baseline,
    candidate: feed(candidate, other),
    added,
    combined: baseline.matched + added.matched,
  };
}
