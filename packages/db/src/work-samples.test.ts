import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { readGrowthEvidence } from "./growth-evidence.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { changeWorkSample, readWorkSamples } from "./work-samples.js";

it("keeps samples local, idempotent, removable and separate from synced attribution", async () => {
  const { db, close } = await createTestDb();
  try {
    const owner = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    const other = CandidateId.parse(randomUUID());
    const sample = {
      kind: "case_study" as const,
      url: "https://example.com/clinic",
      title: "Clinic intake",
      contribution: "Redesigned triage",
      skills: ["Training"],
    };
    const add = { action: "add" as const, requestId: randomUUID(), sample };
    expect(await changeWorkSample(db, owner, add)).toBe("changed");
    expect(await changeWorkSample(db, owner, add)).toBe("unchanged");
    expect(
      await changeWorkSample(db, owner, {
        ...add,
        requestId: randomUUID(),
        sample: { ...sample, title: "Duplicate" },
      }),
    ).toBe("duplicate");
    expect(await readWorkSamples(db, other)).toEqual([]);
    const [row] = await readWorkSamples(db, owner);
    if (!row) throw Error("No sample");
    const { id } = row;
    expect(await readGrowthEvidence(db, owner)).toContainEqual({
      id,
      kind: "project",
      what: sample.title,
      how: sample.skills,
      quote: "Self-reported work — Clinic intake. Redesigned triage",
    });
    const remove = { action: "remove" as const, id };
    expect(await changeWorkSample(db, other, remove)).toBe("unchanged");
    expect(await changeWorkSample(db, owner, remove)).toBe("changed");
    expect(await changeWorkSample(db, owner, add)).toBe("stale");
    expect(await readGrowthEvidence(db, owner)).toEqual([]);
    const events = await db
      .select({ type: domainEvent.type, payload: domainEvent.payload })
      .from(domainEvent);
    expect(events.filter((e) => e.type.startsWith("growth.sample_")).map((e) => e.payload)).toEqual(
      [{ id }, { id }],
    );
    await expect(db.execute(sql`delete from growth_work_sample_removal`)).rejects.toThrow();
    await expect(db.execute(sql`update growth_work_sample set sample=sample`)).rejects.toThrow();
  } finally {
    close();
  }
});

it("accepts a certificate as self-reported evidence without a public link", async () => {
  const { db, close } = await createTestDb();
  try {
    const owner = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    const sample = {
      kind: "certification" as const,
      url: null,
      title: "Project planning",
      contribution: "Completed the course",
      skills: ["Planning"],
    };
    expect(
      await changeWorkSample(db, owner, { action: "add", requestId: randomUUID(), sample }),
    ).toBe("changed");
    expect((await readWorkSamples(db, owner))[0]?.sample).toEqual(sample);
  } finally {
    await close();
  }
});
