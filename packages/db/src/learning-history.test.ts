import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { proposal } from "@northstar/evidence";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { changeLearning, learningHistory } from "./learning-history.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

it("isolates revisions, concurrent imports, reviews, removals and stale evidence", async () => {
  const { db, close } = await createTestDb();
  try {
    const id = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    const other = CandidateId.parse(randomUUID());
    const item = proposal.parse({
      sourceKind: "college",
      externalId: "nurse",
      title: "Nursing",
      skills: ["Patient safety"],
    });
    const add = { action: "propose" as const, items: [{ item, mode: "self_reported" as const }] };
    expect(
      (await Promise.all([changeLearning(db, id, add), changeLearning(db, id, add)])).sort(),
    ).toEqual(["changed", "unchanged"]);
    const [row] = await learningHistory(db, id);
    if (!row) throw Error();
    expect(row.body.confirmedSkills).toEqual([]);
    const decision = { action: "review" as const, id: row.id, skills: item.skills };
    expect(await learningHistory(db, other)).toEqual([]);
    expect(await changeLearning(db, other, decision)).toBe("stale");
    expect(await changeLearning(db, id, { ...decision, skills: ["SQL"] })).toBe("stale");
    expect(await changeLearning(db, id, decision)).toBe("changed");
    expect(await changeLearning(db, id, decision)).toBe("stale");
    expect(await changeLearning(db, id, add)).toBe("unchanged");
    expect((await learningHistory(db, id))[0]?.body.confirmedSkills).toEqual(item.skills);
    expect(
      await changeLearning(db, id, {
        action: "propose",
        items: [{ item: { ...item, title: "Different" }, mode: "self_reported" }, ...add.items],
      }),
    ).toBe("stale");
    expect((await learningHistory(db, id))[0]?.body.confirmedSkills).toEqual(item.skills);
    item.title = "Advanced nursing";
    await changeLearning(db, id, add);
    const [next] = await learningHistory(db, id);
    if (!next) throw Error();
    expect(next.body.confirmationState).toBe("pending");
    expect(await changeLearning(db, id, { action: "remove", id: next.id })).toBe("changed");
    expect(await changeLearning(db, id, add)).toBe("unchanged");
    expect(await learningHistory(db, id)).toEqual([]);
    await expect(db.execute(sql`delete from growth_evidence_history`)).rejects.toThrow();
    await expect(db.execute(sql`update growth_evidence_history set body=body`)).rejects.toThrow();
    await expect(db.execute(sql`truncate growth_evidence_history`)).rejects.toThrow();
  } finally {
    await close();
  }
});

it("retains verification on an identical public lookup", async () => {
  const { db, close } = await createTestDb();
  try {
    const id = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    const item = proposal.parse({
      sourceKind: "credly",
      externalId: "badge",
      title: "Analytics",
      issuer: "School",
      issuedAt: "2024-01-01",
      skills: ["SQL"],
    });
    const sync = (mode: "verified" | "public_record") =>
      changeLearning(db, id, { action: "propose", items: [{ item, mode }] });
    expect(await sync("verified")).toBe("changed");
    expect(await sync("public_record")).toBe("unchanged");
    expect((await learningHistory(db, id))[0]?.body.evidenceTier).toBe("verified_credential");
    expect(
      await changeLearning(db, id, {
        action: "propose",
        checkedOwnership: true,
        items: [{ item, mode: "public_record" }],
      }),
    ).toBe("changed");
    expect((await learningHistory(db, id))[0]?.body.attributionMode).toBe("public_record");
  } finally {
    await close();
  }
});
