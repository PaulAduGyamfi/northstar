import { CandidateId } from "@northstar/domain";
import { expect, it } from "vitest";
import { countAlertListings, readAlertPage, setAlertEmployerUrl } from "./alert-page.js";
import { alertCoverage, linkAlert, saveAlert } from "./linkedin-alerts.js";
import { alertLead, candidate, job } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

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
    expect(await countAlertListings(db, owner, now)).toBe(0);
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
    await saveAlert(db, owner, "e".repeat(64), new Date(now.getTime() + 1), [job(2020)]);
    await saveAlert(db, owner, "f".repeat(64), now, [job(0)]);
    expect(await countAlertListings(db, owner, now)).toBe(21);
    expect(
      await setAlertEmployerUrl(
        db,
        owner,
        "2010",
        "https://jobs.example.com/2010",
        new Date("2026-10-02"),
      ),
    ).toBe(true);
    const history = await alertCoverage(db, owner, now, "older");
    expect(history.listings?.map((row) => row.postingId)).toEqual(["2010"]);
    expect(history.unique).toBe(21);
    expect((await alertCoverage(db, owner, now, true)).listings).toHaveLength(21);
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

it("stores only a sanitized user-supplied URL on the owner's recent unmatched alert", async () => {
  const test = await createTestDb();
  try {
    const { db } = test;
    const rows = await db
      .insert(candidate)
      .values([{ displayName: "Test" }, { displayName: "Other" }])
      .returning();
    const owner = CandidateId.parse(rows[0]?.id);
    const other = CandidateId.parse(rows[1]?.id);
    const now = new Date("2026-12-15T12:00:00Z");
    const lead = {
      candidateId: owner,
      postingId: "10",
      title: "Engineer",
      company: "Globex",
      location: "Boston",
      lastSeen: now,
    };
    const [matched] = await db
      .insert(job)
      .values({ candidateId: owner, url: "https://example.com/23", status: "draft" })
      .returning();
    if (!matched) throw new Error("Missing job");
    await db
      .insert(alertLead)
      .values([
        lead,
        { ...lead, candidateId: other },
        { ...lead, postingId: "11", lastSeen: new Date(now.getTime() - 30 * 86_400_000 - 1) },
        { ...lead, postingId: "12", lastSeen: new Date(now.getTime() + 1) },
        { ...lead, postingId: "13", jobId: matched.id },
        { ...lead, postingId: "0" },
        { ...lead, postingId: "14", candidateId: other },
      ]);
    const url = "https://jobs.example.com/job?jobId=42";
    const set = (postingId: string, link = url) =>
      setAlertEmployerUrl(db, owner, postingId, link, now);
    for (const postingId of ["11", "12", "13", "0", "14", "999"]) {
      expect(await set(postingId)).toBe(false);
    }
    for (const link of [
      "",
      "http://example.com/jobs",
      "https://www.linkedin.com/jobs/view/10",
      "https://127.0.0.1/test",
    ]) {
      expect(await set("10", link)).toBe(false);
    }
    expect(await set("10", `${url}&utm_source=example`)).toBe(true);
    // Even a malformed card carrying an extra field cannot supply a link from Gmail.
    const card = { ...lead, postingId: "15", employerUrl: url };
    await saveAlert(db, owner, "a".repeat(64), now, [card]);
    for (const employerUrl of ["http://example.com", `${url}${"a".repeat(2048)}`]) {
      const insert = db.insert(alertLead).values({ ...lead, postingId: "16", employerUrl });
      expect(await sqlState(insert)).toBe("23514");
    }
    const saved = await db.select().from(alertLead);
    expect(saved.filter((row) => row.employerUrl !== null)).toEqual([
      { ...lead, jobId: null, employerUrl: url },
    ]);

    const captured = "https://jobs.example.com/role?jobId=123&source=SN_LinkedIn";
    await linkAlert(db, owner, "15", matched.id, captured);
    expect((await alertCoverage(db, owner, now)).listings).toBeUndefined();
    const recent = await alertCoverage(db, owner, now, true);
    expect(recent.listings?.map((row) => row.postingId)).toEqual(["15", "13", "10"]);
    expect(recent.listings?.[0]).toMatchObject({ employerUrl: captured, jobId: matched.id });
    expect(await set("15")).toBe(false);
    expect(
      (await alertCoverage(db, other, now, true)).listings?.every(
        (row) => row.employerUrl === null,
      ),
    ).toBe(true);
  } finally {
    await test.close();
  }
});
