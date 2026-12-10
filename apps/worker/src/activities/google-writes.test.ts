import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { googleWritesPorts } from "../wiring.js";
import {
  createGoogleWritesActivities,
  type GoogleWritesPorts,
  googleWritesLetter,
  type WriteRun,
} from "./google-writes.js";

// The worker's writes with the stored write grant (NS-415 slice 3): the activity on fakes, and its
// ports on an in-process database with no Google. Every id here is invented.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const DAY = new Date("2026-12-10T12:00:00Z");
const CLEAN: WriteRun = { approved: 0, written: 0, stuck: 0, stoppedBy: null, grant: null };

function ports(run: WriteRun | Error, over: Partial<GoogleWritesPorts> = {}) {
  const runs: string[] = [];
  const letters: { key: string; why: string }[] = [];
  const p: GoogleWritesPorts = {
    ready: () => true,
    run: async (what) => {
      runs.push(what);
      if (run instanceof Error) throw run;
      return run;
    },
    beat: () => undefined,
    recordLetter: async ({ key, why }) => {
      letters.push({ key, why });
      return { ok: true, value: { id: "l", replayed: false } } as never;
    },
    now: () => DAY,
    ...over,
  };
  return { activities: createGoogleWritesActivities(p), runs, letters };
}

describe("a pass of the Google writes (NS-415 slice 3)", () => {
  it("does nothing until the writes client and vault key are set", async () => {
    const f = ports(CLEAN, { ready: () => false });
    const r = await f.activities.writeGoogle({ candidateId: CANDIDATE, what: "gmail_drafts" });
    expect([r, f.runs]).toEqual([{ ran: false, why: "not_set_up" }, []]);
  });

  it("reports how many approved items it wrote, counts only", async () => {
    const f = ports({ approved: 3, written: 2, stuck: 1, stoppedBy: null, grant: null });
    const r = await f.activities.writeGoogle({ candidateId: CANDIDATE, what: "prep_writes" });
    expect([r, f.runs, f.letters]).toEqual([
      { ran: true, approved: 3, written: 2, stuck: 1 },
      ["prep_writes"],
      [],
    ]);
  });

  it("says it stopped partway when Google didn't answer, with no letter", async () => {
    const f = ports({ ...CLEAN, approved: 2, stoppedBy: "DraftWriteError" });
    const r = await f.activities.writeGoogle({ candidateId: CANDIDATE, what: "gmail_drafts" });
    expect([r, f.letters]).toEqual([
      { ran: true, approved: 2, written: 0, stuck: 0, stopped: true },
      [],
    ]);
  });

  it("reads a paused, unconnected or held-back grant as not running, with no letter", async () => {
    const answers = [];
    for (const grant of ["paused", "not_connected", "held_back"] as const) {
      const f = ports({ ...CLEAN, grant });
      answers.push([
        await f.activities.writeGoogle({ candidateId: CANDIDATE, what: "gmail_drafts" }),
        f.letters.length,
      ]);
    }
    expect(answers).toEqual([
      [{ ran: false, why: "paused" }, 0],
      [{ ran: false, why: "not_connected" }, 0],
      [{ ran: false, why: "held_back" }, 0],
    ]);
  });

  it("letters a grant Google stopped, or a refused client, once a kind a UTC day", async () => {
    const broken = ports({ ...CLEAN, grant: "broken" });
    await broken.activities.writeGoogle({ candidateId: CANDIDATE, what: "gmail_drafts" });
    const refused = ports({ ...CLEAN, grant: "client_refused" });
    await refused.activities.writeGoogle({ candidateId: CANDIDATE, what: "prep_writes" });
    expect([...broken.letters, ...refused.letters]).toEqual([
      { key: `google.write_pass:${CANDIDATE}:gmail_drafts:broken:2026-12-10`, why: "broken" },
      {
        key: `google.write_pass:${CANDIDATE}:prep_writes:client_refused:2026-12-10`,
        why: "client_refused",
      },
    ]);
  });

  it("fails a pass that threw by its error's class only, so Temporal retries it", async () => {
    class SecretBearingError extends Error {}
    const f = ports(new SecretBearingError("token test-secret leaked"));
    const thrown = await f.activities
      .writeGoogle({ candidateId: CANDIDATE, what: "gmail_drafts" })
      .catch((e: unknown) => e);
    expect([
      thrown instanceof ApplicationFailure,
      (thrown as ApplicationFailure).message,
      (thrown as ApplicationFailure).nonRetryable,
    ]).toEqual([true, "SecretBearingError", false]);
  });

  it("refuses an unknown kind before doing anything", async () => {
    const f = ports(CLEAN);
    const thrown = await f.activities
      .writeGoogle({ candidateId: CANDIDATE, what: "send_email" })
      .catch((e: unknown) => e);
    expect([(thrown as ApplicationFailure).type, f.runs]).toEqual(["InvalidInput", []]);
  });
});

describe("googleWritesLetter (NS-415 slice 3)", () => {
  it("names each reason for Needs your attention", () => {
    const c = CandidateId.parse(CANDIDATE);
    expect(
      (["failed", "unreadable", "client_refused", "broken"] as const).map(
        (why) => googleWritesLetter(c, "gmail_drafts", "k", why).reasonCode,
      ),
    ).toEqual([
      "gmail_drafts_pass_failed",
      "write_grant_unreadable",
      "write_client_refused",
      "write_grant_broken",
    ]);
  });
});

describe("googleWritesPorts (NS-415 slice 3)", () => {
  it("asks Google nothing and opens no key while nothing approved waits", async () => {
    const { db, close } = await createTestDb();
    try {
      const seeded = await seedApplication(db, "queued");
      const candidateId = CandidateId.parse(seeded.candidateId);
      // A key file that doesn't exist: reading it would throw, so a clean answer proves no read.
      const p = googleWritesPorts(
        db,
        {
          client: { clientId: "2-test.apps.googleusercontent.com", clientSecret: "test-secret" },
          vaultKeyFile: "/nonexistent/test.key",
        },
        () => undefined,
      );
      expect([
        await p.run("gmail_drafts", candidateId),
        await p.run("prep_writes", candidateId),
      ]).toEqual([CLEAN, CLEAN]);
    } finally {
      await close();
    }
  });

  it("is not ready without the writes client", () => {
    expect(googleWritesPorts({} as never, null, () => undefined).ready()).toBe(false);
  });
});
