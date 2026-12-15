import { CandidateId } from "@northstar/domain";
import { expect, it } from "vitest";
import { readAlertPage } from "./alert-page.js";
import { saveAlert } from "./linkedin-alerts.js";
import { candidate } from "./schema.js";
import { createTestDb } from "./test/pglite.js";

it("paginates only this owner's recent listings, newest first with stable ties", async () => {
  const test = await createTestDb();
  try {
    const { db } = test;
    const rows = await db
      .insert(candidate)
      .values([{ displayName: "Test" }, { displayName: "Other" }])
      .returning();
    const owner = CandidateId.parse(rows[0]?.id),
      other = CandidateId.parse(rows[1]?.id);
    const now = new Date("2026-12-15T12:00:00Z");
    const job = (id: number) => ({
      postingId: String(id),
      title: "Sales manager",
      company: "Globex",
      location: "Boston",
    });
    await saveAlert(
      db,
      owner,
      "a".repeat(64),
      new Date(now.getTime() - 1000),
      Array.from({ length: 20 }, (_, i) => job(i + 100)),
    );
    await saveAlert(db, owner, "b".repeat(64), now, [job(50), job(111)]);
    await saveAlert(db, other, "c".repeat(64), now, [job(1010)]);
    await saveAlert(db, owner, "d".repeat(64), new Date("2026-10-01"), [job(2010)]);
    const first = await readAlertPage(db, owner, now, 1);
    const second = await readAlertPage(db, owner, now, 2);
    expect(first.more).toBe(true);
    expect(first.jobs).toHaveLength(20);
    expect(first.jobs.slice(0, 2).map((j) => j.postingId)).toEqual(["50", "111"]);
    expect(second.more).toBe(false);
    expect(second.jobs.map((j) => j.postingId)).toEqual(["100"]);
    expect(new Set([...first.jobs, ...second.jobs].map((j) => j.postingId)).size).toBe(21);
  } finally {
    await test.close();
  }
});
