import {
  addWatch,
  applySchema,
  type Db,
  listOpenHandoffs,
  schema,
  setFeatureSetting,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { liftHeadlessFreezeForTests } from "@northstar/domain";
import { renderResumeDocx } from "@northstar/profile";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CHROMIUM, IN_CI } from "./test/ats-pages.js";
import { CAREER_HOST, routedGenericLaunch, stubCareerSite } from "./test/career-pages.js";
import { FEED_URL, fakeAts, loop, seedCandidate } from "./test/loop-harness.js";

// The general form filler end to end (#794 item 39, part 1): one synthetic job with no job-site
// source, found in a watched feed, goes through the worker's own activities on PGlite. The board
// poll saves and scores it, the starter queues it, the job pipeline tailors the resume and hands it
// to the general filler. That reads the career site's page before approval and files the package
// with the Gate. Paul approves it, the relay signals the run, and the submit activity drives the
// real Apply Gateway's `submitGeneric` with the real generic driver, behind its checking proxy and
// WebRTC check, in a real Chromium. The career site is a stub on 127.0.0.1 reached through a browser
// route; only the fake ATS, Temporal and the site's DNS answer are stand-ins. In CI a missing
// browser fails these tests instead of skipping them.

type Hosted = { ats: "lever" | "workable"; url: string; atsPostingId: string; applyPath: string };
let host = CAREER_HOST;
let db: Db;
let close: () => Promise<void>;
let site: ReturnType<typeof stubCareerSite>;
// These tests cover the general filler's kept code while headless sending is frozen to Greenhouse,
// Ashby and Lever (NS-477): the freeze is lifted for each test and put back after it.
let restoreFreeze: () => void = () => {};
beforeEach(async () => {
  restoreFreeze = liftHeadlessFreezeForTests();
  ({ db, close } = await createTestDb());
  host = CAREER_HOST;
  site = stubCareerSite();
  await site.start();
});
afterEach(async () => {
  restoreFreeze();
  try {
    // Every request the driver's guard let through went to the career site and nowhere else (the
    // guard runs first and aborts what it refuses before this test's route sees it).
    const asked = new Set(site.browserRequests);
    expect(asked.size).toBeGreaterThan(0);
    expect([...asked].filter((o) => o !== `https://${host}`)).toEqual([]);
    // And the checking proxy never dialled out: nothing reached the network.
    expect(site.dials).toBe(0);
  } finally {
    // Cleanup runs even when an expect above fails, so the real failure isn't hidden by a leak.
    await site.stop();
    await close();
  }
});

const RUN_1 = "11111111-1111-4111-8111-111111111111";
const withBrowser = it.runIf(CHROMIUM !== null || IN_CI);

// One multipart part's value as the site received it, or the file name of a file part.
function part(body: Buffer | undefined, name: string): string | null {
  const text = body?.toString("latin1") ?? "";
  const match = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(text);
  return match?.[1] ?? null;
}
function fileName(body: Buffer | undefined, name: string): string | null {
  const text = body?.toString("latin1") ?? "";
  return new RegExp(`name="${name}"; filename="([^"]+)"`).exec(text)?.[1] ?? null;
}

// One job from the watched feed to an approved round whose run was signalled. Paul approves it
// himself unless `profileRule` leaves ADR-0050's built-in rule on, which then approves it at filing.
async function approvedRound(profileRule = false, word?: Uint8Array, hosted?: Hosted) {
  if (CHROMIUM === null) throw new Error("no Chromium for the general filler: install it first");
  const candidateId = await seedCandidate(db, [], { profileRule, ...(word ? { word } : {}) });
  await addWatch(db, {
    candidateId,
    now: new Date(Date.now() - 60 * 60_000),
    watch: { ats: "feed", board: FEED_URL, url: FEED_URL, tier: 1 },
  });
  // Sending is on, so the general filler's read may open a browser (`genericReady`).
  await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
  if (hosted) {
    host = new URL(hosted.url).host;
    site.entry.applyPath = hosted.applyPath;
    site.entry.hosted = true;
  }
  const l = loop(db, candidateId, fakeAts(), {
    chromiumPath: CHROMIUM,
    launch: async () => {
      throw new Error("no job-site form in this test");
    },
    launchGeneric: routedGenericLaunch(site, host),
  });
  await l.poll();
  if (hosted) {
    // Polling may merge a typed source with the same role from a feed.
    const [job] = await db.select().from(schema.job);
    if (!job) throw new Error("no job from feed");
    const { ats, atsPostingId, url } = hosted;
    await db
      .insert(schema.jobSource)
      .values({ candidateId, jobId: job.id, ats, atsPostingId, url, method: "ats_api" });
  }
  await l.startPass();
  const applicationId = l.applicationOf();
  const run = await l.runOnce(applicationId, RUN_1);
  const { pending } = await l.approve();
  await l.relay();
  return { candidateId, l, applicationId, run, pending };
}

withBrowser(
  "a job on a company's own career site is read, filed, approved and sent once through the general filler with proof",
  async () => {
    const { candidateId, l, applicationId, run, pending } = await approvedRound();
    const sent = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    const body = site.received[0];
    expect({
      run: run.kind,
      pending: pending.length,
      sent: sent.kind === "done" && [sent.outcome, sent.reason],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      received: site.received.length,
      answers: ["fname", "lname", "visa"].map((n) => part(body, n)),
      // The application's own tagged address (VER-007).
      email: /^test\+ns-[a-z2-7]{6}@example\.com$/.test(part(body, "mail") ?? ""),
      resume: fileName(body, "cv"),
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      // The general filler's browser opened twice: the read before approval, then the submit. The
      // retry found the claim and opened none.
      launches: l.launches,
      claims: (await db.select().from(applySchema.applySubmission)).length,
      proofs: (await db.select().from(applySchema.submissionProof)).length,
      status: (await db.select().from(schema.application))[0]?.status,
    }).toEqual({
      run: "submission_started",
      pending: 1,
      sent: ["submitted", null],
      retry: ["submitted", true],
      received: 1,
      answers: ["Test", "Person", "no"],
      email: true,
      resume: "Test-Person-resume.pdf",
      handoffs: [],
      launches: ["generic", "generic"],
      claims: 1,
      proofs: 1,
      status: "submitted",
    });
  },
  120_000,
);

withBrowser(
  "a hosted Lever application built only from Paul's details goes out with no tap, once (ADR-0050, NS-552)",
  async () => {
    // The rule sends only on a job site Paul switched on (ADR-0093), never a company's own career
    // site: here the job's hosted Lever posting, with Lever on.
    const leverId = "00000000-0000-4000-8000-000000000012";
    const { candidateId, l, applicationId, run, pending } = await approvedRound(true, undefined, {
      ats: "lever",
      url: `https://jobs.lever.co/globex/${leverId}`,
      atsPostingId: leverId,
      applyPath: `/globex/${leverId}/apply`,
    });
    const sent = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    expect({
      run: run.kind,
      // Nothing waited for Paul: the built-in rule approved it when it was filed.
      pending: pending.length,
      sent: sent.kind === "done" && [sent.outcome, sent.reason],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      received: site.received.length,
      claims: (await db.select().from(applySchema.applySubmission)).length,
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
    }).toEqual({
      run: "submission_started",
      pending: 0,
      sent: ["submitted", null],
      retry: ["submitted", true],
      received: 1,
      claims: 1,
      handoffs: [],
    });
  },
  120_000,
);

withBrowser(
  "a company's own career site application built only from Paul's details waits for his OK: the rule never sends there (NS-552)",
  async () => {
    const { l, applicationId, run, pending } = await approvedRound(true);
    const sent = await l.submit(applicationId);
    expect({
      run: run.kind,
      // It waited for Paul, who approved it in To approve (the harness's approve), and then it went.
      pending: pending.length,
      sent: sent.kind === "done" && [sent.outcome, sent.reason],
      received: site.received.length,
    }).toEqual({
      run: "submission_started",
      pending: 1,
      sent: ["submitted", null],
      received: 1,
    });
  },
  120_000,
);

withBrowser(
  "a career site whose form asks a new question after approval gets nothing: the run stops before typing, as a check for Paul",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    site.fault.changed = true;
    const step = await l.submit(applicationId);
    expect({
      step: step.kind === "done" && [step.outcome, step.reason],
      received: site.received.length,
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      status: (await db.select().from(schema.application))[0]?.status,
    }).toEqual({
      step: ["needs_human", "form_changed"],
      received: 0,
      handoffs: ["form_changed"],
      status: "needs_human",
    });
  },
  120_000,
);

withBrowser(
  "a Word resume reaches the employer with the original bytes and correct MIME type",
  async () => {
    const word = await renderResumeDocx(
      {
        summary: [
          { text: "Built order services in TypeScript.", atomIds: ["a"] },
          { text: "Ran the billing database on PostgreSQL.", atomIds: ["b"] },
        ],
        sections: [],
        skills: [],
        notClaimed: [],
      },
      { roles: [], education: [], skills: [], atoms: [] },
    );
    const { l, applicationId } = await approvedRound(false, new Uint8Array(word));
    await l.submit(applicationId);
    expect(site.received).toHaveLength(1);
    const body = site.received[0];
    expect(fileName(body, "cv")).toBe("Test-Person-resume.docx");
    expect(
      body?.includes(
        "Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe(true);
    expect(body?.includes(word)).toBe(true);
  },
  90000,
);

const id = "00000000-0000-4000-8000-000000000011";
const cases: (Hosted | undefined | "GET button")[] = [
  {
    ats: "lever",
    url: `https://jobs.lever.co/globex/${id}`,
    atsPostingId: id,
    applyPath: `/globex/${id}/apply`,
  },
  {
    ats: "workable",
    url: "https://apply.workable.com/globex/j/A210",
    atsPostingId: "globex/A210",
    applyPath: "/globex/j/A210/apply/",
  },
  undefined,
  "GET button",
];
for (const entry of cases) {
  const source = entry === "GET button" ? undefined : entry;
  withBrowser(
    `${source?.ats ?? entry ?? "two Apply links"} survives a transient outage, sends once, and saves one receipt`,
    async () => {
      site.fault.unavailable = 1;
      site.entry.discover = !source;
      site.entry.getButton = entry === "GET button";
      const { candidateId, l, applicationId, run } = await approvedRound(true, undefined, source);
      expect(run.kind).toBe("submission_started");
      expect(site.received).toHaveLength(0);
      expect(await l.submit(applicationId)).toMatchObject({ kind: "done", outcome: "submitted" });
      expect(await l.submit(applicationId)).toMatchObject({
        kind: "done",
        outcome: "submitted",
        replayed: true,
      });
      expect(site.entry.gets).toBe(3);
      expect(site.received).toHaveLength(1);
      expect(["fname", "lname", "visa"].map((n) => part(site.received[0], n))).toEqual([
        "Test",
        "Person",
        "no",
      ]);
      expect(fileName(site.received[0], "cv")).toBe("Test-Person-resume.pdf");
      expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
      expect(await db.select().from(applySchema.submissionProof)).toHaveLength(1);
      expect((await db.select().from(schema.application))[0]?.status).toBe("submitted");
    },
    120_000,
  );
}
