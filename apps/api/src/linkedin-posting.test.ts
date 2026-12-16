import {
  alertCoverage,
  fitSchema,
  linkAlert,
  listJobs,
  nextAlertLink,
  PREFERENCE_DEFAULTS,
  profileSchema,
  queueJobForUser,
  readFitWhy,
  readJobDetail,
  readOpenJobs,
  readScorableJobs,
  recordAlertLink,
  saveAlert,
  savePreferences,
  schema,
  setAlertEmployerUrl,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { expect, it } from "vitest";
import { jobWhy } from "./jobs.js";
import { importLinkedInPosting } from "./linkedin-posting.js";

const title = "Software Engineer";
const card = (postingId: string) => ({ postingId, title, company: "Globex", location: "Remote" });
const description = "Develop internal tools.\nRequirements\n- TypeScript";
const url = "https://jobs.example.com/job?jobId=123&source=SN_LinkedIn";

it("backfills a link during a scan, including fit evidence and a real queueable job, without rescoring the whole inbox", async () => {
  const { db, close } = await createTestDb();
  try {
    const now = new Date();
    const earlier = new Date(+now - 86400000);
    const [c, other] = await db
      .insert(schema.candidate)
      .values([{ displayName: "One" }, { displayName: "Two" }])
      .returning();
    const owner = CandidateId.parse(c?.id);
    const stranger = CandidateId.parse(other?.id);
    const [resume] = await db
      .insert(profileSchema.profileSource)
      .values({
        candidateId: owner,
        kind: "resume",
        fileName: "resume.md",
        textSha256: "d".repeat(64),
      })
      .returning();
    if (!resume) throw Error("fixture");
    await db.insert(profileSchema.experienceAtom).values({
      candidateId: owner,
      sourceId: resume.id,
      what: "Built an API with TypeScript",
      how: ["TypeScript"],
      sourceQuote: "Built an API with TypeScript",
      position: 0,
    });
    await savePreferences(db, {
      candidateId: owner,
      values: { ...PREFERENCE_DEFAULTS, titles: [title], remote: ["remote"] },
      now,
    });
    const [employer] = await db
      .insert(schema.company)
      .values({ candidateId: owner, name: "Unrelated" })
      .returning();
    if (!employer) throw Error("fixture");
    await db.insert(schema.job).values({
      candidateId: owner,
      companyId: employer.id,
      url: "https://jobs.example.com/other",
      title: "Other",
    });
    await saveAlert(db, owner, "a".repeat(64), earlier, [card("123")]);
    await setAlertEmployerUrl(db, owner, "123", url, earlier);
    const next = () => nextAlertLink(db, owner, now, now);
    expect(await next()).toBe("123");
    expect(
      (await importLinkedInPosting(db, stranger, "123", url, now, { description })).saved,
    ).toBeNull();
    const result = await importLinkedInPosting(db, owner, "123", url, now, { description });
    const jobId = result.saved?.jobId;
    if (!jobId) throw Error("expected job");
    expect(result.linked).toBe(false);
    expect(await next()).toBeNull();
    expect((await alertCoverage(db, owner, now, true)).listings?.[0]).toMatchObject({
      jobId,
      employerUrl: url,
    });
    expect(await readJobDetail(db, owner, jobId)).toMatchObject({
      id: jobId,
      title,
      company: "Globex",
      description,
      remote: "remote",
      status: "ready",
      firstSeenAt: earlier,
      fit: { score: 100 },
      application: null,
    });
    const why = await readFitWhy(db, { candidateId: owner, jobIds: [jobId] });
    expect(jobWhy(why.get(jobId))).toMatchObject({
      title: "exact",
      place: "ok",
      mustHave: { matched: 1, total: 1 },
    });
    expect(await readOpenJobs(db, owner)).toHaveLength(2);
    expect(await readScorableJobs(db, owner, jobId)).toMatchObject([{ id: jobId }]);
    expect((await queueJobForUser(db, owner, jobId)).ok).toBe(true);
    // A manual save of the same posting keeps the original job, score and application.
    const repeat = await importLinkedInPosting(
      db,
      owner,
      "123",
      url,
      now,
      { title, company: "Globex", description: "changed" },
      true,
    );
    expect(repeat.saved).toEqual({ jobId, status: "unchanged" });
    expect(await db.select().from(fitSchema.fitScore)).toHaveLength(1);
    expect(await readJobDetail(db, owner, jobId)).toMatchObject({
      description,
      application: { status: "queued" },
    });
    expect(await listJobs(db, stranger)).toEqual([]);
  } finally {
    await close();
  }
}, 20000);

it("keeps earlier saves, retries missing details once per click, respects pasted destinations and reuses ATS IDs", async () => {
  const { db, close } = await createTestDb();
  try {
    const now = new Date();
    const earlier = new Date(+now - 1000);
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const owner = CandidateId.parse(c?.id);
    const legacy = "https://www.linkedin.com/jobs/view/42/";
    const [old] = await db
      .insert(schema.job)
      .values({
        candidateId: owner,
        status: "draft",
        url: legacy,
        title: "User title",
        firstSeenAt: earlier,
      })
      .returning();
    if (!old) throw Error("fixture");
    await db
      .insert(schema.jobSource)
      .values({ candidateId: owner, jobId: old.id, url: legacy, method: "text" });
    await saveAlert(db, owner, "b".repeat(64), earlier, [card("42")]);
    await recordAlertLink(db, owner, "42", url, earlier);
    expect(await nextAlertLink(db, owner, now, now)).toBe("42");
    const saved = await importLinkedInPosting(
      db,
      owner,
      "42",
      url.replace("SN_LinkedIn", "LinkedIn"),
      now,
      { description },
    );
    expect(saved.saved?.jobId).toBe(old.id);
    expect(await listJobs(db, owner)).toMatchObject([
      { id: old.id, status: "ready", title: "User title", fit: null },
    ]);
    expect((await alertCoverage(db, owner, now, true)).listings?.[0]).toMatchObject({
      jobId: old.id,
      employerUrl: url,
    });
    await saveAlert(db, owner, "c".repeat(64), earlier, [card("43")]);
    await setAlertEmployerUrl(db, owner, "43", url, now);
    const changed = "https://jobs.example.com/other";
    expect(
      (await importLinkedInPosting(db, owner, "43", changed, now, { description }, true)).conflict,
    ).toBe(true);
    expect(
      (await importLinkedInPosting(db, owner, "43", changed, now, { description })).saved,
    ).toBeNull();
    expect(await nextAlertLink(db, owner, now, now)).toBeNull();
    const route = "https://jobs.example.com/#/role/77";
    const [draft] = await db
      .insert(schema.job)
      .values({ candidateId: owner, url: route, status: "draft", firstSeenAt: earlier })
      .returning();
    if (!draft) throw Error("fixture");
    await linkAlert(db, owner, "77", draft.id, route, earlier);
    const later = new Date(+now + 500);
    expect(await nextAlertLink(db, owner, later, later)).toBe("77");
    const recovered = await importLinkedInPosting(db, owner, "77", route, later, {
      title,
      company: "Globex",
      description,
    });
    expect(recovered.saved?.jobId).toBe(draft.id);
    expect(await readJobDetail(db, owner, draft.id)).toMatchObject({
      url: route,
      description,
      status: "ready",
    });
    expect(await nextAlertLink(db, owner, later, later)).toBe("43");
    await importLinkedInPosting(db, owner, "43", null, later);
    expect(await nextAlertLink(db, owner, later, later)).toBeNull();
    const board = "https://boards.greenhouse.io/globex/jobs/555";
    const manual = await importLinkedInPosting(
      db,
      owner,
      "55",
      board,
      later,
      { title, company: "Globex", description },
      true,
    );
    await saveAlert(db, owner, "d".repeat(64), later, [card("55"), card("56")]);
    const syndicated = await importLinkedInPosting(
      db,
      owner,
      "56",
      board.replace("boards.", "job-boards."),
      later,
      { description },
    );
    expect(syndicated.saved?.jobId).toBe(manual.saved?.jobId);
    expect(await listJobs(db, owner)).toHaveLength(3);
    expect(await nextAlertLink(db, owner, later, later)).toBeNull();
  } finally {
    await close();
  }
}, 20000);
