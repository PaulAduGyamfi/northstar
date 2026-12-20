import { randomUUID } from "node:crypto";
import { CandidateId, PROFILE_RULE_NAME } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordNeedsHuman } from "./apply-write.js";
import type { Db } from "./db.js";
import { currentState, setKillSwitch } from "./kill-switch-write.js";
import { checkProfileSiteBreaker } from "./profile-site-breaker.js";
import { killSwitch } from "./resilience-schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, setGateClock, withTriggersOff } from "./test/pglite.js";

// The per-site breaker for the built-in rule (NS-572, ADR-0093 item 5) on PGlite. Attempts are
// written straight into the tables with triggers off (a reader's test, as db.md allows), each with
// its own approval decision. Synthetic ids and an example.com apply URL only.

// Attempts start an hour before the database's real now(), after the sites were turned on two
// hours before it: the breaker reads a site's attempts since its newest "on", and a switch row is
// stamped by the database's now() (both clocks are now() outside tests).
let BASE = new Date();
const APPLY_URL = "https://boards.example.com/acme/jobs/1";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let minute = 0;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  minute = 0;
  BASE = new Date(Date.now() - 60 * 60_000);
  await setGateClock(db, new Date());
  for (const site of ["greenhouse", "lever", "ashby"] as const) {
    await db.insert(killSwitch).values({
      candidateId,
      subsystem: `agent:profile-send.${site}`,
      enabled: true,
      actor: "user",
      reason: "Turned on in a test of the breaker",
      setAt: new Date(BASE.getTime() - 60 * 60_000),
    });
  }
});

afterEach(() => close());

type Attempt = {
  site?: "greenhouse" | "lever" | "ashby";
  // `submitted`, `in_progress`, or a needs_human reason.
  ending: string;
  // When it started, when not the next minute after BASE.
  at?: Date;
  pressed?: boolean;
  handoffOutcome?: "mail_confirmed" | "submitted" | "gave_up";
  // Who approved it: the built-in rule (default), Paul, or Paul's own saved rule.
  by?: "rule" | "paul" | "saved_rule";
};

// One attempt, a minute after the last, with its own request and decision. Returns its id.
async function attempt(a: Attempt): Promise<string> {
  const at = a.at ?? new Date(BASE.getTime() + ++minute * 60_000);
  const submissionId = randomUUID();
  await withTriggersOff(db, async () => {
    const requestId = randomUUID();
    const decisionId = randomUUID();
    const facts = {
      fit: 80,
      adapter: "known",
      formSeenBefore: false,
      answers: [],
      profileOnly: true,
      site: a.site ?? "greenhouse",
    };
    await db.execute(sql`
      insert into approval_request (id, candidate_id, kind, subject, content_sha256, facts, actor, idempotency_key, requested_at)
      values (${requestId}, ${candidateId}, 'application_package', ${`application_package:${randomUUID()}`},
        ${"a".repeat(64)}, ${JSON.stringify(facts)}::jsonb, 'agent:apply', ${randomUUID()}, ${at})
    `);
    const by = a.by ?? "rule";
    await db.execute(sql`
      insert into approval_decision (id, candidate_id, request_id, decision, decided_by, policy_set_id, rule_name, decided_at, effective_at)
      values (${decisionId}, ${candidateId}, ${requestId}, 'approved',
        ${by === "paul" ? "user" : "policy"}, ${by === "saved_rule" ? randomUUID() : null},
        ${by === "paul" ? null : by === "saved_rule" ? "strong" : PROFILE_RULE_NAME}, ${at}, ${at})
    `);
    const running = a.ending === "in_progress";
    const submitted = a.ending === "submitted";
    await db.execute(sql`
      insert into apply_submission (id, candidate_id, application_id, decision_id, ats, requisition_key, idempotency_key, status, reason, started_at, finished_at)
      values (${submissionId}, ${candidateId}, ${applicationId}, ${decisionId}, 'greenhouse',
        ${`greenhouse:${randomUUID()}`}, ${`application:${randomUUID()}:submit`},
        ${running ? "in_progress" : submitted ? "submitted" : "needs_human"},
        ${running || submitted ? null : a.ending}, ${at}, ${running ? null : at})
    `);
    if (a.pressed ?? true) {
      await db.execute(sql`
        insert into apply_submission_press (submission_id, candidate_id, pressed_at)
        values (${submissionId}, ${candidateId}, ${at})
      `);
    }
    if (a.handoffOutcome) {
      const handoffId = randomUUID();
      await db.execute(sql`
        insert into apply_handoff (id, candidate_id, submission_id, apply_url, created_at)
        values (${handoffId}, ${candidateId}, ${submissionId}, ${APPLY_URL}, ${at})
      `);
      await db.execute(sql`
        insert into apply_handoff_done (candidate_id, handoff_id, outcome, done_at)
        values (${candidateId}, ${handoffId}, ${a.handoffOutcome}, ${at})
      `);
    }
  });
  return submissionId;
}

const greenhouseOn = () => currentState(db, candidateId, "agent:profile-send.greenhouse");
const check = (submissionId: string) => checkProfileSiteBreaker(db, candidateId, submissionId);

describe("the per-site breaker's check (NS-572, NS-587: trips after one)", () => {
  it("switches Greenhouse off after one send with no receipt, as system, with one feed line", async () => {
    const only = await attempt({ ending: "no_confirmation" });
    const answer = await check(only);
    const events = await db
      .select({ actor: domainEvent.actor, payload: domainEvent.payload })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "kill_switch.set")),
      );
    const bySystem = events.filter(
      (e) =>
        e.actor === "system" &&
        (e.payload as { subsystem?: string }).subsystem === "agent:profile-send.greenhouse",
    );
    expect([answer, await greenhouseOn(), bySystem.map((e) => e.payload)]).toEqual([
      "tripped",
      false,
      [
        {
          subsystem: "agent:profile-send.greenhouse",
          enabled: false,
          reason: "Paused after 1 unverified send",
        },
      ],
    ]);
  });

  it("trips on one ambiguous run with no press row (doubt counts)", async () => {
    const only = await attempt({ ending: "outcome_unknown", pressed: false });
    expect([await check(only), await greenhouseOn()]).toEqual(["tripped", false]);
  });

  it("trips on one timeout after the press", async () => {
    const only = await attempt({ ending: "driver_error" });
    expect([await check(only), await greenhouseOn()]).toEqual(["tripped", false]);
  });

  it("never trips when the newest send was confirmed", async () => {
    await attempt({ ending: "no_confirmation" });
    const confirmed = await attempt({ ending: "submitted" });
    expect([await check(confirmed), await greenhouseOn()]).toEqual(["ok", true]);
  });

  it("counts a stop a receipt email later proved as verified", async () => {
    const proved = await attempt({ ending: "no_confirmation", handoffOutcome: "mail_confirmed" });
    expect([await check(proved), await greenhouseOn()]).toEqual(["ok", true]);
  });

  it("skips stops before a press: they neither count nor clear a confirmed send", async () => {
    await attempt({ ending: "submitted" });
    const beforePress = await attempt({ ending: "form_changed", pressed: false });
    expect([await check(beforePress), await greenhouseOn()]).toEqual(["ok", true]);
  });

  it("never reads Paul's own approvals or his saved rule's", async () => {
    await attempt({ ending: "no_confirmation", by: "paul" });
    const byPaul = await attempt({ ending: "no_confirmation", by: "paul" });
    const bySavedRule = await attempt({ ending: "no_confirmation", by: "saved_rule" });
    expect([await check(byPaul), await check(bySavedRule), await greenhouseOn()]).toEqual([
      "not_rule",
      "not_rule",
      true,
    ]);
  });

  it("switches off only the site whose send went unverified", async () => {
    const lever = await attempt({ ending: "no_confirmation", site: "lever" });
    expect([
      await check(lever),
      await currentState(db, candidateId, "agent:profile-send.lever"),
      await greenhouseOn(),
    ]).toEqual(["tripped", false, true]);
  });

  it("never lets a newer confirmed send on another site hide this site's unverified one", async () => {
    const greenhouse = await attempt({ ending: "no_confirmation" });
    await attempt({ ending: "submitted", site: "lever" });
    expect([await check(greenhouse), await greenhouseOn()]).toEqual(["tripped", false]);
  });

  it("never lets a newer send Paul approved himself hide the rule's unverified one", async () => {
    const rule = await attempt({ ending: "no_confirmation" });
    await attempt({ ending: "submitted", by: "paul" });
    expect([await check(rule), await greenhouseOn()]).toEqual(["tripped", false]);
  });

  it("keeps an unverified send counted after a later stop before the press", async () => {
    await attempt({ ending: "no_confirmation" });
    const beforePress = await attempt({ ending: "form_changed", pressed: false });
    expect([await check(beforePress), await greenhouseOn()]).toEqual(["tripped", false]);
  });

  it("never counts another site's unverified send toward this one", async () => {
    await attempt({ ending: "no_confirmation", site: "lever" });
    const beforePress = await attempt({ ending: "form_changed", pressed: false });
    expect([await check(beforePress), await greenhouseOn()]).toEqual(["ok", true]);
  });

  it("never counts a send Paul approved himself toward the rule's", async () => {
    await attempt({ ending: "no_confirmation", by: "paul" });
    await attempt({ ending: "no_confirmation", by: "saved_rule" });
    const beforePress = await attempt({ ending: "form_changed", pressed: false });
    expect([await check(beforePress), await greenhouseOn()]).toEqual(["ok", true]);
  });

  it("starts the run over when Paul turns the site back on", async () => {
    const tripping = await attempt({ ending: "no_confirmation" });
    const tripped = await check(tripping);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:profile-send.greenhouse",
      enabled: true,
      actor: "user",
      reason: "Paul turned Greenhouse back on",
    });
    // After his "on": a stop before any press. The unverified send before his "on" doesn't count,
    // so the site stays on.
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    const beforePress = await attempt({ ending: "form_changed", pressed: false, at: later(1) });
    expect([tripped, await check(beforePress), await greenhouseOn()]).toEqual([
      "tripped",
      "ok",
      true,
    ]);
  });

  it("answers already_off and stores nothing when Paul had switched the site off", async () => {
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:profile-send.greenhouse",
      enabled: false,
      actor: "user",
      reason: "Paul paused Greenhouse",
    });
    const only = await attempt({ ending: "no_confirmation" });
    expect(await check(only)).toBe("already_off");
  });
});

describe("the breaker after each ending recordNeedsHuman records (NS-572, NS-587)", () => {
  it.each([
    ["a missing receipt", "no_confirmation", true],
    ["an ambiguous run the stale sweep closes", "outcome_unknown", false],
    ["a timeout after the press", "driver_error", true],
  ] as const)(
    "switches the site off after %s, the first unverified send",
    async (_name, reason, pressed) => {
      const running = await attempt({ ending: "in_progress", pressed });
      const ended = await recordNeedsHuman(db, candidateId, running, reason, APPLY_URL);
      expect([ended.ok, await greenhouseOn()]).toEqual([true, false]);
    },
  );

  it("leaves the site on after a stop before the press", async () => {
    await attempt({ ending: "submitted" });
    const running = await attempt({ ending: "in_progress", pressed: false });
    const ended = await recordNeedsHuman(db, candidateId, running, "form_changed", APPLY_URL);
    expect([ended.ok, await greenhouseOn()]).toEqual([true, true]);
  });
});
