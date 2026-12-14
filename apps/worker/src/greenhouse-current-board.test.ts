import { applySchema, type Db, listOpenHandoffs, schema } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CHROMIUM, GREENHOUSE_HOSTS, IN_CI, routedLaunch, stubAtsPages } from "./test/ats-pages.js";
import { fakeAts, loop, seedCandidate } from "./test/loop-harness.js";

// Greenhouse's current board end to end (#794 item 8): the beta test's loop drives the real
// Chromium, through the worker's own submit activity, the Apply Gateway and the Playwright form
// driver, against a stub page built on the 2026-12-02 recording's structure. That page has fields
// with ids and no names, a react-select dropdown whose list renders only after typing, its required
// stand-in input, and a `method="get"` form that only the page's own script sends. The older form
// (named fields, a native select, `method="post"`) is what `beta-e2e.test.ts` drives. The
// confirmation page stays hand-written until Paul records a real one. In CI a missing browser fails
// these tests instead of skipping them.

let db: Db;
let close: () => Promise<void>;
let stub: ReturnType<typeof stubAtsPages>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  stub = stubAtsPages();
  stub.fault.board = "current";
  await stub.start();
});
afterEach(async () => {
  // The browser asked for nothing but Greenhouse's own pages.
  const asked = new Set(stub.browserRequests);
  expect(asked.size).toBeGreaterThan(0);
  expect([...asked].filter((o) => !GREENHOUSE_HOSTS.some((h) => o === `https://${h}`))).toEqual([]);
  await stub.stop();
  await close();
});

const RUN_1 = "11111111-1111-4111-8111-111111111111";
const withBrowser = it.runIf(CHROMIUM !== null || IN_CI);

async function approvedRound() {
  if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
  const candidateId = await seedCandidate(db);
  const l = loop(db, candidateId, fakeAts("sponsorship", stub.fault.confirmEmail), {
    chromiumPath: CHROMIUM,
    launch: routedLaunch(stub, 10_000),
  });
  await l.poll();
  await l.startPass();
  const applicationId = l.applicationOf();
  await l.runOnce(applicationId, RUN_1);
  await l.approve();
  await l.relay();
  return { candidateId, l, applicationId };
}

// One multipart part's value, as the page's script sent it.
function part(body: Buffer | undefined, name: string): string | null {
  const text = body?.toString("latin1") ?? "";
  const match = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(text);
  return match?.[1] ?? null;
}

withBrowser(
  "an approved application on Greenhouse's current board is sent once by the page's own script and recorded as submitted",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    const sent = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    const body = stub.received[0];
    expect({
      sent: sent.kind === "done" && [sent.outcome, sent.replayed],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      received: stub.received.length,
      answers: ["first_name", "last_name", "question_1"].map((n) => part(body, n)),
      // The application's own tagged address (VER-007).
      email: /^test\+ns-[a-z2-7]{6}@example\.com$/.test(part(body, "email") ?? ""),
      resume: /name="resume"; filename="[^"]+\.pdf"/.test(body?.toString("latin1") ?? ""),
      // By reason, so a stop says which one it was.
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      claims: (await db.select().from(applySchema.applySubmission)).length,
      status: (await db.select().from(schema.application))[0]?.status,
    }).toEqual({
      sent: ["submitted", false],
      retry: ["submitted", true],
      received: 1,
      answers: ["Test", "Person", "No"],
      email: true,
      resume: true,
      handoffs: [],
      claims: 1,
      status: "submitted",
    });
  },
  90_000,
);

withBrowser(
  "a current board whose script doesn't send the form: no application reaches Greenhouse, and it ends as a handoff, never as submitted",
  async () => {
    stub.fault.scriptSends = false;
    const { candidateId, l, applicationId } = await approvedRound();
    const step = await l.submit(applicationId);
    expect({
      step: step.kind === "done" && [step.outcome, step.reason],
      received: stub.received.length,
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      status: (await db.select().from(schema.application))[0]?.status,
    }).toEqual({
      step: ["needs_human", "no_confirmation"],
      received: 0,
      handoffs: ["no_confirmation"],
      status: "needs_human",
    });
  },
  90_000,
);

withBrowser(
  "a required custom email confirmation receives the same tagged address as the standard field",
  async () => {
    stub.fault.confirmEmail = true;
    const { l, applicationId } = await approvedRound();
    await l.submit(applicationId);
    expect(stub.received).toHaveLength(1);
    const body = stub.received[0];
    const email = part(body, "email");
    expect(email).toMatch(/^test\+ns-[a-z2-7]{6}@example\.com$/);
    expect(part(body, "question_3")).toBe(email);
  },
  90_000,
);
