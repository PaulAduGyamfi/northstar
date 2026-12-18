import { CandidateId } from "@northstar/domain";
import { expect, it } from "vitest";
import {
  alertLinkCounts,
  knownLinkedInUrl,
  type LinkedInPosting,
  pendingLinkedInDetails,
  recordAlertLink,
  saveLinkedInJob,
  unscoredLinkedInJobs,
} from "./alert-links.js";
import { setAlertEmployerUrl } from "./alert-page.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { recordJobAddedByUser, removeSavedJob } from "./job-added-write.js";
import { readJobDetail } from "./job-detail-read.js";
import { listJobs } from "./job-write.js";
import { alertCoverage, linkAlert, saveAlert } from "./linkedin-alerts.js";
import { recordPostingCheck } from "./liveness-write.js";
import { profileSource } from "./profile-schema.js";
import { candidate, company, job, jobChannel, jobSource, postingCheck } from "./schema.js";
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
    expect(await recordAlertLink(db, owner, "31", null, now)).toBe(false);
    expect(await recordAlertLink(db, owner, "77", target, now)).toBe(true);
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
    expect(await recordAlertLink(db, owner, "78", target, now)).toBe(true);
    // A later explicit capture can merge its canonicalized source into the same job.
    const canonical = target.replace("&source=SN_LinkedIn", "");
    await db.insert(jobSource).values({ ...source, url: canonical });
    expect((await readJobDetail(db, owner, saved.id))?.url).toBe(canonical);
  } finally {
    await close();
  }
});

it("links a LinkedIn-only match on a later check and refuses invalid, removed, closed or resolved jobs", async () => {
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
    expect(await recordAlertLink(db, owner, "87", null, now)).toBe(false);
    for (const id of ["88", "89", "90", "91", "92", "93", "94", "95", "96", "97"])
      expect(await recordAlertLink(db, owner, id, target, now)).toBe(false);
    const later = new Date(now.getTime() + 1000);
    expect(await recordAlertLink(db, owner, "87", target, later)).toBe(true);
    expect(await alertLinkCounts(db, owner, later)).toEqual({ ready: 1, pending: 1 });
    // Saving a removed job again makes its LinkedIn posting linkable again.
    const fresh = "https://jobs.example.com/detail?jobId=88";
    expect(await recordAlertLink(db, owner, "88", fresh, later)).toBe(false);
    await recordJobAddedByUser(db, { candidateId: owner, jobId: removed.id });
    expect(await recordAlertLink(db, owner, "88", fresh, later)).toBe(true);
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
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 1, pending: 1 });
    // The owner's link never resolves another owner's lead for the same posting ID.
    expect(await knownLinkedInUrl(db, other, "17", now)).toBeNull();
    expect(await alertLinkCounts(db, other, now)).toEqual({ ready: 0, pending: 1 });
  } finally {
    await close();
  }
});
it("links prior and incoming alerts, refusing stale, malformed, foreign and already linked rows", async () => {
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
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 0, pending: 2 });
    expect(await recordAlertLink(db, owner, "17", null, now)).toBe(false);
    await saveAlert(db, owner, "d".repeat(64), now, [card("21")]);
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
    expect(await alertLinkCounts(db, owner, now)).toEqual({ ready: 1, pending: 3 });
  } finally {
    await close();
  }
});

function details(url: string): LinkedInPosting {
  return {
    source: { url, method: "text", ats: null, atsPostingId: null },
    matches: (prior) => prior === url,
    fields: (location) => ({
      title: null,
      company: null,
      location,
      remote: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      salaryPeriod: null,
      seniority: null,
      requirements: [],
      niceToHaves: [],
      applyUrl: url,
      ats: null,
      description: "Manage teams.",
      postedAt: null,
    }),
  };
}

it("backfills a linked draft that predates posting checks without creating a second job", async () => {
  const { db, owner, other, close } = await setup();
  try {
    await saveAlert(db, owner, "a".repeat(64), earlier, [card("22")]);
    await setAlertEmployerUrl(db, owner, "22", target, earlier);
    const [draft] = await db
      .insert(job)
      .values({
        candidateId: owner,
        status: "draft",
        title: "Edited role",
        url: target,
        firstSeenAt: earlier,
      })
      .returning();
    if (!draft) throw Error("missing draft");
    await linkAlert(db, owner, "22", draft.id);
    expect(await db.select().from(postingCheck)).toEqual([]);
    expect(await knownLinkedInUrl(db, owner, "22", now)).toBe(target);
    expect(await knownLinkedInUrl(db, other, "22", now)).toBeNull();
    expect(await pendingLinkedInDetails(db, owner, now, 10)).toEqual([
      { postingId: "22", url: target, title: "Manager", company: "Globex" },
    ]);
    const wrong = "https://jobs.example.com/other";
    expect((await saveLinkedInJob(db, owner, "22", wrong, now, details(wrong))).saved).toBeNull();
    // A failed extension attempt must not consume the employer retry.
    expect(await knownLinkedInUrl(db, owner, "22", now)).toBe(target);
    expect(
      (await saveLinkedInJob(db, owner, "22", target, now, details(target))).saved?.jobId,
    ).toBe(draft.id);
    expect(await readJobDetail(db, owner, draft.id)).toMatchObject({
      status: "ready",
      title: "Edited role",
      description: "Manage teams.",
      company: "Globex",
    });
    expect(await pendingLinkedInDetails(db, owner, now, 10)).toEqual([]);
    expect(await knownLinkedInUrl(db, owner, "22", now)).toBeNull();
    expect((await saveLinkedInJob(db, owner, "22", target, now, details(target))).saved).toBeNull();
    expect(await db.select().from(job)).toHaveLength(1);
    expect(await unscoredLinkedInJobs(db, owner, now)).toEqual([draft.id]);
    expect(await unscoredLinkedInJobs(db, other, now)).toEqual([]);
    const [source] = await db
      .insert(profileSource)
      .values({
        candidateId: owner,
        kind: "resume",
        fileName: "resume.md",
        textSha256: "a".repeat(64),
      })
      .returning();
    const pref = await savePreferences(db, {
      candidateId: owner,
      values: PREFERENCE_DEFAULTS,
      now,
    });
    if (!source || !pref.current) throw Error("missing preferences");
    await saveFitScore(db, {
      candidateId: owner,
      jobId: draft.id,
      preferenceId: pref.current.id,
      preferenceVersion: 1,
      profileSourceId: source.id,
      jobFingerprint: "c".repeat(64),
      score: 80,
      band: "queue",
      reason: "ok",
      stretch: false,
      components: { title: 1 },
      evidence: { matched: [], unmatched: [] },
      now,
    });
    expect(await unscoredLinkedInJobs(db, owner, now)).toEqual([]);
  } finally {
    await close();
  }
});

it("pages through link-only alerts, earlier saves and employer sources without revisiting completed IDs", async () => {
  const { db, owner, other, close } = await setup();
  try {
    await saveAlert(db, owner, "1".repeat(64), earlier, [card("31"), card("32"), card("33")]);
    await saveAlert(db, other, "2".repeat(64), earlier, [card("32")]);
    await saveAlert(db, owner, "3".repeat(64), new Date("2026-10-01"), [card("34")]);
    await recordAlertLink(db, owner, "31", target, now);
    await setAlertEmployerUrl(db, owner, "32", "https://jobs.example.com/32", earlier);
    await setAlertEmployerUrl(db, owner, "34", target, new Date("2026-10-02"));
    const [saved, legacy] = await db
      .insert(job)
      .values([
        {
          candidateId: owner,
          status: "draft",
          url: "https://jobs.example.com/35",
          firstSeenAt: earlier,
        },
        {
          candidateId: owner,
          status: "draft",
          url: "https://www.linkedin.com/jobs/view/36/",
          firstSeenAt: earlier,
        },
      ])
      .returning();
    if (!saved || !legacy) throw Error("missing saved jobs");
    await linkAlert(db, owner, "35", saved.id, saved.url, earlier);
    const source = "https://jobs.example.com/36";
    await db
      .insert(jobSource)
      .values({ candidateId: owner, jobId: legacy.id, url: source, method: "text" });
    const batch = await pendingLinkedInDetails(db, owner, now, 2);
    expect(batch).toHaveLength(2);
    const rest = await pendingLinkedInDetails(
      db,
      owner,
      now,
      10,
      batch.map((r) => r.postingId),
    );
    const all = [...batch, ...rest];
    expect(all.map((r) => r.postingId).sort()).toEqual(["31", "32", "35", "36"]);
    for (const row of all)
      expect(await knownLinkedInUrl(db, owner, row.postingId, now)).toEqual(row.url);
    expect(await pendingLinkedInDetails(db, other, now, 4)).toEqual([]);
    expect(
      await pendingLinkedInDetails(
        db,
        owner,
        now,
        4,
        all.map((r) => r.postingId),
      ),
    ).toEqual([]);
    await saveAlert(db, owner, "4".repeat(64), now, [card("35"), card("36"), card("37")]);
    const [board] = await db
      .insert(job)
      .values({
        candidateId: owner,
        status: "draft",
        url: "https://jobs.example.com/37",
        firstSeenAt: earlier,
      })
      .returning();
    if (!board) throw Error("missing board");
    await linkAlert(db, owner, "37", board.id);
    expect(await pendingLinkedInDetails(db, owner, now, 10)).toHaveLength(5);
    expect(await knownLinkedInUrl(db, owner, "37", now)).toBe(board.url);
    expect(
      (await saveLinkedInJob(db, owner, "37", board.url, now, details(board.url))).saved?.jobId,
    ).toBe(board.id);
    for (const row of all) {
      const saved = await saveLinkedInJob(db, owner, row.postingId, row.url, now, details(row.url));
      expect(saved.saved?.jobId).toBeTruthy();
      if (row.postingId === "36") expect(saved.saved?.jobId).toBe(legacy.id);
    }
    expect(await pendingLinkedInDetails(db, owner, now, 10)).toEqual([]);
    expect(await unscoredLinkedInJobs(db, owner, now)).toHaveLength(5);
    expect(await db.select().from(job)).toHaveLength(5);
  } finally {
    await close();
  }
});

it("does not read employer URLs for withdrawn saves, closed listings or stale jobs", async () => {
  const { db, owner, close } = await setup();
  try {
    const [removed, closed, expired, old] = await db
      .insert(job)
      .values(
        ["41", "42", "43", "44"].map((id) => ({
          candidateId: owner,
          status: "draft",
          url: `https://jobs.example.com/${id}`,
          firstSeenAt: id === "44" ? new Date("2026-10-01") : earlier,
        })),
      )
      .returning();
    if (!removed || !closed || !expired || !old) throw Error("missing jobs");
    for (const row of [removed, closed, expired, old])
      await linkAlert(db, owner, row.url.slice(-2), row.id, row.url, earlier);
    await saveAlert(db, owner, "f".repeat(64), earlier, ["41", "42", "43", "44"].map(card));
    await removeSavedJob(db, { candidateId: owner, jobId: removed.id });
    for (let i = 0; i < 2; i++)
      await recordPostingCheck(db, {
        candidateId: owner,
        jobId: closed.id,
        ats: null,
        outcome: "closed",
      });
    await db
      .insert(jobChannel)
      .values({ candidateId: owner, jobId: expired.id, channel: "feed", expiresAt: earlier })
      .onConflictDoUpdate({
        target: [jobChannel.candidateId, jobChannel.jobId, jobChannel.channel],
        set: { expiresAt: earlier },
      });
    expect(await pendingLinkedInDetails(db, owner, now, 10)).toEqual([]);
    for (const row of [removed, closed, expired, old]) {
      expect(await knownLinkedInUrl(db, owner, row.url.slice(-2), now)).toBeNull();
      expect(
        (await saveLinkedInJob(db, owner, row.url.slice(-2), row.url, now, details(row.url))).saved,
      ).toBeNull();
    }
  } finally {
    await close();
  }
});

it("rechecks a board source acquired after an alert, even before the lead has a job ID", async () => {
  const { db, owner, close } = await setup();
  try {
    const ids = ["51", "52", "53", "54", "55"];
    const url = (id: string) => `https://jobs.example.com/${id}`;
    await saveAlert(db, owner, "c".repeat(64), earlier, ids.map(card));
    for (const id of ids) await setAlertEmployerUrl(db, owner, id, url(id), earlier);
    const batch = await pendingLinkedInDetails(db, owner, now, 10);
    expect(batch).toHaveLength(5);
    const rows = await db
      .insert(job)
      .values(
        ids.map((id) => ({
          candidateId: owner,
          status: "draft",
          url: url(id),
          firstSeenAt: id === "51" ? new Date("2026-10-01") : earlier,
        })),
      )
      .returning();
    const [, removed, closed, conflict, open] = rows;
    if (!removed || !closed || !conflict || !open) throw Error("missing jobs");
    await db.insert(jobSource).values(
      rows.map((row) => ({
        candidateId: owner,
        jobId: row.id,
        url: row.url,
        method: "text",
      })),
    );
    await removeSavedJob(db, { candidateId: owner, jobId: removed.id });
    for (let i = 0; i < 2; i++)
      await recordPostingCheck(db, {
        candidateId: owner,
        jobId: closed.id,
        ats: null,
        outcome: "closed",
      });
    // A distinct draft already owns the alert. Never put the employer's
    // details onto a different job, or split the lead and posting check.
    const [draft] = await db
      .insert(job)
      .values({
        candidateId: owner,
        url: conflict.url,
        status: "draft",
        firstSeenAt: earlier,
      })
      .returning();
    if (!draft) throw Error("missing draft");
    await linkAlert(db, owner, "54", draft.id);
    expect((await pendingLinkedInDetails(db, owner, now, 10)).map((row) => row.postingId)).toEqual([
      "55",
    ]);
    for (const item of batch) {
      const result = await saveLinkedInJob(
        db,
        owner,
        item.postingId,
        item.url,
        now,
        details(item.url),
      );
      expect(result.saved?.jobId).toBe(item.postingId === "55" ? open.id : undefined);
    }
    expect(await db.select().from(postingCheck)).toMatchObject([
      { postingId: "55", jobId: open.id },
    ]);
    expect(await knownLinkedInUrl(db, owner, "55", now)).toBeNull();
    expect(await unscoredLinkedInJobs(db, owner, now)).toEqual([open.id]);
  } finally {
    await close();
  }
});

it("retries a score for a complete legacy save with only a unique employer source", async () => {
  const { db, owner, close } = await setup();
  try {
    const [employer] = await db
      .insert(company)
      .values({ candidateId: owner, name: "Globex" })
      .returning();
    if (!employer) throw Error("missing company");
    const rows = await db
      .insert(job)
      .values(
        [
          "https://linkedin.com/jobs/view/61/",
          "https://linkedin.com/jobs/view/62/?currentJobId=63",
          "https://jobs.example.com/unrelated",
          "https://linkedin.com/jobs/view/64/",
        ].map((url) => ({
          candidateId: owner,
          companyId: employer.id,
          title: "Manager",
          description: "Manage teams.",
          url,
          firstSeenAt: earlier,
        })),
      )
      .returning();
    await db.insert(jobSource).values(
      rows.map((row, index) => ({
        candidateId: owner,
        jobId: row.id,
        url: `https://jobs.example.com/role/${index}`,
        method: "text",
      })),
    );
    const ambiguous = rows[3];
    if (!ambiguous) throw Error("missing job");
    await db
      .insert(jobSource)
      .values({ candidateId: owner, jobId: ambiguous.id, url: target, method: "text" });
    expect(await unscoredLinkedInJobs(db, owner, now)).toEqual([rows[0]?.id]);
    expect(await pendingLinkedInDetails(db, owner, now, 5)).toEqual([]);
  } finally {
    await close();
  }
});

it("lists an alert's posting once when a provider's source shares its job's employer URL (NS-528)", async () => {
  const { db, owner, close } = await setup();
  try {
    const url = "https://jobs.example.com/61";
    await saveAlert(db, owner, "d".repeat(64), earlier, [card("61")]);
    await setAlertEmployerUrl(db, owner, "61", url, earlier);
    const [row] = await db
      .insert(job)
      .values({ candidateId: owner, status: "draft", url, firstSeenAt: earlier })
      .returning();
    if (!row) throw Error("missing job");
    await db.insert(jobSource).values([
      { candidateId: owner, jobId: row.id, url, method: "text" },
      {
        candidateId: owner,
        jobId: row.id,
        url,
        method: "provider",
        provider: "fantastic_jobs",
        providerPostingId: "fj-61",
      },
    ]);
    expect((await pendingLinkedInDetails(db, owner, now, 10)).map((r) => r.postingId)).toEqual([
      "61",
    ]);
  } finally {
    await close();
  }
});
