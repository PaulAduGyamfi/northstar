import {
  addWatch,
  applySchema,
  listOpenHandoffs,
  readApplicationTimeline,
  readDiagnostic,
  setFeatureSetting,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { expect, it, vi } from "vitest";
import { ASHBY_HOST, ASHBY_URL, stubAshbySite } from "./test/ashby-site.js";
import { CHROMIUM, IN_CI } from "./test/ats-pages.js";
import { routedGenericLaunch } from "./test/career-pages.js";
import { fakeAts, loop, seedCandidate } from "./test/loop-harness.js";

// Actual worker activities, Gate, persistence and browser. Only Temporal, DNS and the synthetic
// site are fixtures. A 200 response is deliberately identical across all three outcomes.
const withBrowser = it.runIf(CHROMIUM !== null || IN_CI);
for (const outcome of ["receipt", "validation", "ambiguous"] as const) {
  withBrowser(
    `an Ashby ${outcome} outcome survives the browser and database boundaries without a second click`,
    async () => {
      if (CHROMIUM === null) throw new Error("install Chromium for the Ashby regression");
      const { db, close } = await createTestDb();
      const site = stubAshbySite(outcome);
      const browserEvents: unknown[] = [];
      const log = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
        if (typeof line !== "string") return;
        try {
          browserEvents.push(JSON.parse(line));
        } catch {}
      });
      try {
        await site.start();
        const candidateId = await seedCandidate(db, []);
        await addWatch(db, {
          candidateId,
          now: new Date(Date.now() - 60 * 60_000),
          watch: { ats: "ashby", board: "globex", url: "https://jobs.ashbyhq.com/globex", tier: 1 },
        });
        await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
        const ats = fakeAts();
        const fetchFixture = ats.deps.fetch;
        ats.deps.fetch = (async (...args: Parameters<typeof fetch>) => {
          if (
            String(args[0]) ===
            "https://api.ashbyhq.com/posting-api/job-board/globex?includeCompensation=true"
          ) {
            return new Response(
              JSON.stringify({
                jobs: [
                  {
                    id: "00000000-0000-4000-8000-000000000001",
                    title: "Backend Engineer",
                    descriptionPlain:
                      "Requirements:\n- Experience with TypeScript\n- Experience with PostgreSQL",
                    publishedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
                    jobUrl: ASHBY_URL.replace("/application", ""),
                    applyUrl: ASHBY_URL,
                  },
                ],
              }),
              { headers: { "content-type": "application/json" } },
            );
          }
          return fetchFixture(...args);
        }) as typeof fetch;
        const l = loop(db, candidateId, ats, {
          chromiumPath: CHROMIUM,
          launch: async () => {
            throw new Error("only the Ashby generic driver may open");
          },
          launchGeneric: routedGenericLaunch(site, ASHBY_HOST),
        });
        expect(await l.poll()).toMatchObject({ added: 1, failed: 0, scored: 1 });
        const started = await l.startPass();
        expect(started.on && started.queue.queued).toBe(1);
        const applicationId = l.applicationOf();
        const run = await l.runOnce(applicationId, "11111111-1111-4111-8111-111111111111");
        expect(run.kind).toBe("submission_started");
        expect(site.received).toHaveLength(0);
        expect((await l.approve()).pending).toHaveLength(1);
        await l.relay();
        const sent = await l.submit(applicationId);
        const retry = await l.submit(applicationId);
        expect(
          site.received,
          JSON.stringify({
            sent,
            retry,
            diagnostic: (await readDiagnostic(db, candidateId, applicationId))?.steps,
          }),
        ).toEqual([
          {
            name: "Test Person",
            email: expect.stringMatching(/^test\+ns-[a-z2-7]{6}@example\.com$/),
            // The candidate's own saved choice, never inferred by the model or the fixture.
            sponsor: "no",
            resume: "Test-Person-resume.pdf",
          },
        ]);
        expect(site.uploads).toHaveLength(2);
        expect(browserEvents).toContainEqual(
          expect.objectContaining({
            msg: "Ashby file attachment",
            result: "success_reported",
            status: 200,
          }),
        );
        expect(browserEvents).toContainEqual(
          expect.objectContaining({
            msg: "Ashby post-click network",
            submitRequests: 1,
            submitStatuses: [200],
            submitResults: ["success_reported"],
          }),
        );
        expect(l.launches).toEqual(["generic", "generic"]);
        expect(await db.select().from(applySchema.applySubmission)).toHaveLength(1);
        expect(await db.select().from(applySchema.applySubmissionPress)).toHaveLength(1);
        const proof = await db.select().from(applySchema.submissionProof);
        const timeline = await readApplicationTimeline(db, candidateId, applicationId);
        if (outcome === "receipt") {
          expect(sent.kind === "done" && sent.outcome).toBe("submitted");
          expect(retry.kind === "done" && retry.replayed).toBe(true);
          expect(proof).toHaveLength(1);
          expect(proof[0]?.confirmationHtml).toContain(
            "Your application was successfully submitted",
          );
          expect(timeline?.application.status).toBe("submitted");
          expect(timeline?.items.some((item) => item.type === "apply_submission.submitted")).toBe(
            true,
          );
          expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
        } else {
          expect(sent.kind === "done" && [sent.outcome, sent.reason]).toEqual([
            "needs_human",
            "no_confirmation",
          ]);
          expect(retry.kind === "done" && [retry.outcome, retry.replayed]).toEqual([
            "needs_human",
            true,
          ]);
          expect(proof).toEqual([]);
          expect(timeline?.application.status).toBe("needs_human");
          expect(timeline?.items.some((item) => item.type === "apply_submission.submitted")).toBe(
            false,
          );
          const diagnostic = await readDiagnostic(db, candidateId, applicationId);
          expect(diagnostic?.pressed).toBe(true);
          expect(diagnostic?.steps).toContainEqual({
            step: "submit",
            outcome: outcome === "validation" ? "validation_failed" : "unconfirmed",
          });
          expect(diagnostic?.screenshotPng?.length).toBeGreaterThan(8);
        }
        expect(new Set(site.browserRequests)).toEqual(new Set([`https://${ASHBY_HOST}`]));
        expect(site.dials).toBe(0);
      } finally {
        log.mockRestore();
        await site.stop();
        await close();
      }
    },
    120_000,
  );
}
