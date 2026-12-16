import { CandidateId } from "@northstar/domain";
import { expect, it } from "vitest";
import { alertLinkCounts, nextAlertLink, recordAlertLink } from "./alert-links.js";
import { setAlertEmployerUrl } from "./alert-page.js";
import { recordJobAddedByUser, removeSavedJob } from "./job-added-write.js";
import { readJobDetail } from "./job-detail-read.js";
import { listJobs } from "./job-write.js";
import { alertCoverage, linkAlert, saveAlert } from "./linkedin-alerts.js";
import { recordPostingCheck } from "./liveness-write.js";
import { candidate, company, job, jobChannel, jobSource } from "./schema.js";
import { createTestDb } from "./test/pglite.js";

const now = new Date("2026-12-15T12:00:00Z");
const earlier = new Date(now.getTime() - 1000);
const target = "https://jobs.example.com/detail?jobId=132726&source=SN_LinkedIn";
const card = (postingId: string) => ({
  postingId,
  company: "Globex",
  title: "Manager",
  location: "New York",
});
async function setup() {
  const test = await createTestDb();
  const rows = await test.db
    .insert(candidate)
    .values([{ displayName: "Owner" }, { displayName: "Other" }])
    .returning();
  return { ...test, owner: CandidateId.parse(rows[0]?.id), other: CandidateId.parse(rows[1]?.id) };
}

it("resolves earlier LinkedIn saves without changing the original or inventing mail", async () => {
  const { db, owner, close } = await setup();
  try {
    const [employer] = await db
      .insert(company)
      .values({ candidateId: owner, name: "Globex" })
      .returning();
    if (!employer) throw new Error("missing company");
    const input = {
      candidateId: owner,
      companyId: employer.id,
      title: "Manager",
      url: "https://www.linkedin.com/jobs/view/77/",
      firstSeenAt: earlier,
      applyUrl: "https://jobs.example.com/apply",
    };
    const [saved] = await db.insert(job).values(input).returning();
    if (!saved) throw new Error("missing job");
    const source = { candidateId: owner, jobId: saved.id, url: input.url, method: "text" };
    await db.insert(jobSource).values(source);
    await saveAlert(db, owner, "f".repeat(64), now, [card("31")]);
    const next = () => nextAlertLink(db, owner, now, now);
    expect(await next()).toBe("31");
    await recordAlertLink(db, owner, "31", null, now);
    expect(await next()).toBe("77");
    expect(await recordAlertLink(db, owner, "77", target, now)).toBe(true);
    expect(await next()).toBeNull();
    expect(await listJobs(db, owner)).toMatchObject([{ id: saved.id, url: target }]);
    expect((await readJobDetail(db, owner, saved.id))?.url).toBe(target);
    expect(await db.select().from(job)).toMatchObject([input]);
    expect(await db.select().from(jobSource)).toMatchObject([source]);
    expect(await db.select().from(jobChannel)).toEqual([]);
    expect((await alertCoverage(db, owner, now)).unique).toBe(1);
    await saveAlert(db, owner, "e".repeat(64), now, [card("77")]);
    expect((await alertCoverage(db, owner, now)).jobIds).toEqual(new Set([saved.id]));
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 1, pending: 2 });
    const search = "https://www.linkedin.com/jobs/search/?location=here&currentJobId=78";
    await db.insert(job).values([
      { ...input, url: search },
      { ...input, url: `${search}&currentJobId=79` },
    ]);
    expect(await next()).toBe("78");
    expect(await recordAlertLink(db, owner, "78", target, now)).toBe(true);
    expect(await next()).toBeNull();
    // A later explicit capture can merge its canonicalized source into the same job.
    const canonical = target.replace("&source=SN_LinkedIn", "");
    await db.insert(jobSource).values({ ...source, url: canonical });
    expect((await readJobDetail(db, owner, saved.id))?.url).toBe(canonical);
  } finally {
    await close();
  }
});

it("retries a LinkedIn-only match next scan and skips invalid, removed, closed or resolved jobs", async () => {
  const { db, owner, other, close } = await setup();
  try {
    const base = "https://linkedin.com/jobs/view/";
    const draft = { status: "draft", candidateId: owner, firstSeenAt: earlier };
    const [wanted, removed, closed, resolved, expired] = await db
      .insert(job)
      .values([
        { ...draft, url: `${base}manager-at-globex-87` },
        { ...draft, url: `${base}88` },
        { ...draft, url: `${base}89` },
        { ...draft, url: `${base}90` },
        { ...draft, url: `${base}91` },
        { ...draft, url: `${base}92`, postedAt: new Date("2026-10-01") },
        { ...draft, url: `${base}93`, candidateId: other },
        { ...draft, url: `${base}94?currentJobId=95` },
        { ...draft, url: "https://linkedin.com.example.com/jobs/view/96" },
        { ...draft, url: "http://www.linkedin.com/jobs/view/97" },
      ])
      .returning();
    if (!wanted || !removed || !closed || !resolved || !expired) throw new Error("missing job");
    await removeSavedJob(db, { candidateId: owner, jobId: removed.id });
    for (let n = 0; n < 2; n++)
      await recordPostingCheck(db, {
        candidateId: owner,
        jobId: closed.id,
        ats: null,
        outcome: "closed",
      });
    await db
      .insert(jobSource)
      .values({ candidateId: owner, jobId: resolved.id, url: target, method: "text" });
    await db
      .insert(jobChannel)
      .values({ candidateId: owner, jobId: expired.id, channel: "feed", expiresAt: earlier });
    await saveAlert(db, owner, "f".repeat(64), now, [card("87")]);
    await linkAlert(db, owner, "87", wanted.id);
    expect(await nextAlertLink(db, owner, now, now)).toBe("87");
    await recordAlertLink(db, owner, "87", null, now);
    expect(await nextAlertLink(db, owner, now, now)).toBeNull();
    for (const id of ["88", "89", "90", "91", "92", "93", "94", "95", "96", "97"])
      expect(await recordAlertLink(db, owner, id, target, now)).toBe(false);
    const later = new Date(now.getTime() + 1000);
    expect(await nextAlertLink(db, owner, later, later)).toBe("87");
    expect(await recordAlertLink(db, owner, "87", target, later)).toBe(true);
    expect(await alertLinkCounts(db, owner, later)).toEqual({ ready: 1, pending: 1 });
    await recordJobAddedByUser(db, { candidateId: owner, jobId: removed.id });
    expect(await nextAlertLink(db, owner, later, later)).toBe("88");
  } finally {
    await close();
  }
});

it("recovers a save before import only for the same owner and posting", async () => {
  const { db, owner, other, close } = await setup();
  try {
    const [saved] = await db
      .insert(job)
      .values({ candidateId: owner, url: target, status: "draft" })
      .returning();
    if (!saved) throw new Error("missing job");
    await linkAlert(db, owner, "17", saved.id, target, now);
    expect((await alertCoverage(db, owner, now)).unique).toBe(0);
    await saveAlert(db, owner, "a".repeat(64), earlier, [card("17")]);
    await saveAlert(db, other, "b".repeat(64), earlier, [card("17")]);
    expect((await alertCoverage(db, owner, now, true)).listings?.[0]).toMatchObject({
      jobId: saved.id,
      employerUrl: target,
    });
    expect(await db.select().from(jobChannel)).toMatchObject([
      { candidateId: owner, jobId: saved.id, channel: "feed" },
    ]);
    expect(await nextAlertLink(db, owner, now, now)).toBeNull();
    expect(await nextAlertLink(db, other, now, now)).toBe("17");
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 1, pending: 1 });
  } finally {
    await close();
  }
});
it("drains prior and incoming alerts, skipping stale, malformed, foreign and already linked rows", async () => {
  const { db, owner, other, close } = await setup();
  try {
    await saveAlert(db, owner, "a".repeat(64), earlier, [
      card("17"),
      card("15"),
      card("0"),
      card("11?x"),
    ]);
    await saveAlert(db, owner, "b".repeat(64), new Date("2026-10-01"), [card("18")]);
    await saveAlert(db, other, "c".repeat(64), now, [card("19")]);
    const next = () => nextAlertLink(db, owner, now, now);
    expect(await next()).toBe("17");
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 0, pending: 2 });
    expect(await recordAlertLink(db, owner, "17", null, now)).toBe(false);
    expect(await next()).toBe("15");
    await saveAlert(db, owner, "d".repeat(64), now, [card("21")]);
    expect(await next()).toBe("21");
    for (const id of ["0", "18", "19", "26"])
      expect(await recordAlertLink(db, owner, id, target, now)).toBe(false);
    expect(
      await recordAlertLink(db, owner, "21", "https://www.linkedin.com/jobs/view/21", now),
    ).toBe(false);
    expect(
      await recordAlertLink(
        db,
        owner,
        "21",
        `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(target)}&mt=discard`,
        now,
      ),
    ).toBe(true);
    expect(await next()).toBe("15");
    const [different, same] = await db
      .insert(job)
      .values([
        { candidateId: owner, url: "https://jobs.example.com/detail?jobId=99", status: "draft" },
        { candidateId: owner, url: target, status: "draft" },
      ])
      .returning();
    if (!different || !same) throw new Error("missing jobs");
    await linkAlert(db, owner, "21", different.id);
    expect((await alertCoverage(db, owner, now)).jobIds.size).toBe(0);
    await linkAlert(db, owner, "21", same.id);
    expect((await alertCoverage(db, owner, now)).jobIds).toEqual(new Set([same.id]));
    await setAlertEmployerUrl(db, owner, "15", target, now);
    expect(await recordAlertLink(db, owner, "15", "https://wrong.example.com/job", now)).toBe(
      false,
    );
    expect(await next()).toBeNull();
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 1, pending: 3 });
    expect(
      await nextAlertLink(
        db,
        owner,
        new Date(now.getTime() + 1000),
        new Date(now.getTime() + 1000),
      ),
    ).toBe("17");
  } finally {
    await close();
  }
});
