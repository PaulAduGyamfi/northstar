import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalWithdrawal } from "./approval-schema.js";
import { decideApprovals } from "./approval-write.js";
import { setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { networkContact } from "./network-schema.js";
import { forgetNetwork, setNetworkImport } from "./network-write.js";
import { outreachDraft, outreachTarget } from "./outreach-schema.js";
import {
  addOutreachTarget,
  fileOutreachDraft,
  forgetOutreachTarget,
  MAX_OUTREACH_PER_DAY,
  optOutTarget,
  readOutreachDraft,
  readOutreachTargets,
  type TargetInput,
} from "./outreach-write.js";
import { application, company, domainEvent, job } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Outreach targets and notes (NS-538, ADR-0085). Invented people and example.com addresses only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const target = (over: Partial<TargetInput> = {}): TargetInput => ({
  candidateId,
  applicationId,
  contactId: null,
  firstName: "Dana",
  lastName: "Quill",
  role: "team_engineer",
  knownFrom: "none",
  email: "dana.quill@initech.example",
  emailSource: "paul",
  ...over,
});

const added = async (over: Partial<TargetInput> = {}) => {
  const result = await addOutreachTarget(db, target(over));
  if (!result.ok) throw new Error(result.error.kind);
  return result.id;
};

const note = (targetId: string, over: Record<string, unknown> = {}) => ({
  targetId,
  to: "dana.quill@initech.example",
  subject: "About the Backend Engineer role",
  body: "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
  cites: ["atom-1"],
  ...over,
});

// Another application of the same candidate at the same company.
async function sameCompanyApplication(): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Platform Engineer",
      url: "https://jobs.example.com/platform",
    })
    .returning();
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j?.id ?? "", status: "queued" })
    .returning();
  return a?.id ?? "";
}

// An application at a company of its own, so the per-company limit never stops a test's setup.
async function ownCompanyApplication(i: number): Promise<string> {
  const [co] = await db
    .insert(company)
    .values({ candidateId, name: `Co ${i}` })
    .returning();
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId: co?.id ?? "",
      title: "Engineer",
      url: `https://jobs.example.com/${i}`,
    })
    .returning();
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j?.id ?? "", status: "queued" })
    .returning();
  return a?.id ?? "";
}

const events = () =>
  db
    .select({ type: domainEvent.type, payload: domainEvent.payload })
    .from(domainEvent)
    .where(sql`${domainEvent.type} like 'outreach.%'`);

describe("addOutreachTarget (NS-538)", () => {
  it("stores a person Paul picked with the address's status, and records ids only", async () => {
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "initech.example",
      action: "add",
    });
    const id = await added({ emailSource: "pattern" });
    const [row] = await readOutreachTargets(db, candidateId, applicationId);
    expect([row?.emailStatus, row?.optedOut, await events()]).toEqual([
      "pattern_guess",
      false,
      [
        {
          type: "outreach.target_added",
          payload: {
            targetId: id,
            applicationId,
            role: "team_engineer",
            emailStatus: "pattern_guess",
          },
        },
      ],
    ]);
  });

  it("refuses a third active person at one company, across applications", async () => {
    await added();
    await added({ applicationId: await sameCompanyApplication(), email: "sam@initech.example" });
    const third = await addOutreachTarget(db, target({ email: "lee@initech.example" }));
    expect(third).toEqual({ ok: false, error: { kind: "TooManyAtCompany" } });
  });

  it("counts an opted-out person out of the company's two", async () => {
    const first = await added();
    await added({ email: "sam@initech.example" });
    await optOutTarget(db, candidateId, first);
    const third = await addOutreachTarget(db, target({ email: "lee@initech.example" }));
    expect(third.ok).toBe(true);
  });

  it("refuses the same address twice on one application, and another candidate's application", async () => {
    await added();
    const other = await seedApplication(db, "queued");
    expect([
      await addOutreachTarget(db, target()),
      await addOutreachTarget(db, target({ applicationId: other.applicationId })),
    ]).toEqual([
      { ok: false, error: { kind: "AlreadyTarget" } },
      { ok: false, error: { kind: "ApplicationNotFound" } },
    ]);
  });
});

describe("fileOutreachDraft (NS-538)", () => {
  it("files a note that waits for Paul, with the stored draft behind it", async () => {
    const id = await added();
    const filed = await fileOutreachDraft(db, { candidateId, note: note(id) });
    if (!filed.ok) throw new Error(filed.error.kind);
    const stored = await readOutreachDraft(db, candidateId, filed.value.requestId);
    expect([filed.value.decision, filed.value.stored, stored?.to, stored?.emailStatus]).toEqual([
      null,
      true,
      "dana.quill@initech.example",
      "verified",
    ]);
  });

  it("puts the note on the application's timeline with ids only", async () => {
    const id = await added();
    const filed = await fileOutreachDraft(db, { candidateId, note: note(id) });
    const drafted = (await events()).find((e) => e.type === "outreach.drafted");
    expect(drafted?.payload).toEqual({
      targetId: id,
      applicationId,
      requestId: filed.ok ? filed.value.requestId : null,
    });
  });

  it("never files a note to someone who opted out", async () => {
    const id = await added();
    await optOutTarget(db, candidateId, id);
    expect(await fileOutreachDraft(db, { candidateId, note: note(id) })).toEqual({
      ok: false,
      error: { kind: "OptedOut" },
    });
  });

  it("refuses a note to any address but the target's own", async () => {
    const id = await added();
    expect(
      await fileOutreachDraft(db, { candidateId, note: note(id, { to: "else@initech.example" }) }),
    ).toEqual({
      ok: false,
      error: { kind: "WrongAddress" },
    });
  });

  it("refuses a subject that could add a mail header, and stores nothing", async () => {
    const id = await added();
    const filed = await fileOutreachDraft(db, {
      candidateId,
      note: note(id, { subject: "Hi\r\nBcc: x@example.com" }),
    });
    expect([filed, (await db.select().from(outreachDraft)).length]).toEqual([
      { ok: false, error: { kind: "InvalidOutreach", fields: ["subject"] } },
      0,
    ]);
  });

  it("refuses a note for an application that ended (slice 4b-3)", async () => {
    const id = await added();
    await db
      .update(application)
      .set({ status: "withdrawn" })
      .where(eq(application.id, applicationId));
    const filed = await fileOutreachDraft(db, { candidateId, note: note(id) });
    expect(filed).toEqual({ ok: false, error: { kind: "ApplicationEnded" } });
  });

  it("refuses a note past the day's limit", async () => {
    // One target at each of eleven companies, so the per-company limit never stops the setup.
    const results: string[] = [];
    for (let i = 0; i <= MAX_OUTREACH_PER_DAY; i += 1) {
      const [co] = await db
        .insert(company)
        .values({ candidateId, name: `Co ${i}` })
        .returning();
      const [j] = await db
        .insert(job)
        .values({
          candidateId,
          companyId: co?.id ?? "",
          title: "Engineer",
          url: `https://jobs.example.com/${i}`,
        })
        .returning();
      const [a] = await db
        .insert(application)
        .values({ candidateId, jobId: j?.id ?? "", status: "queued" })
        .returning();
      const to = `p${i}@co${i}.example`;
      const id = await added({ applicationId: a?.id ?? "", email: to });
      const filed = await fileOutreachDraft(db, { candidateId, note: note(id, { to }) });
      results.push(filed.ok ? "filed" : filed.error.kind);
    }
    expect(results).toEqual([...Array(MAX_OUTREACH_PER_DAY).fill("filed"), "DailyLimit"]);
  });
});

describe("forgetting (NS-538, ADR-0085 item 3)", () => {
  it("deletes a target and every note filed for them", async () => {
    const id = await added();
    await fileOutreachDraft(db, { candidateId, note: note(id) });
    const forgot = await forgetOutreachTarget(db, candidateId, id);
    expect([
      forgot,
      (await db.select().from(outreachTarget)).length,
      (await db.select().from(outreachDraft)).length,
    ]).toEqual([true, 0, 0]);
  });

  it("deletes a target with the person Paul forgets from his imported list", async () => {
    await setNetworkImport(db, {
      candidateId,
      kind: "linkedin",
      sha256: "a".repeat(64),
      skipped: 0,
      people: [
        {
          firstName: "Dana",
          lastName: "Quill",
          company: "Initech",
          companyKey: "initech",
          title: null,
          connectedOn: null,
          emailDomain: null,
        },
      ],
    });
    const [contact] = await db.select().from(networkContact);
    await added({ contactId: contact?.id ?? null, knownFrom: "linkedin" });
    await forgetNetwork(db, candidateId, { scope: "all" });
    expect((await db.select().from(outreachTarget)).length).toBe(0);
  });

  it("never forgets another candidate's target", async () => {
    const id = await added();
    const other = await seedApplication(db, "queued");
    expect([
      await forgetOutreachTarget(db, CandidateId.parse(other.candidateId), id),
      (await db.select().from(outreachTarget)).length,
    ]).toEqual([false, 1]);
  });
});

describe("an opt-out is final (NS-538, ADR-0085 item 5)", () => {
  it("holds for the same address on another application, in any case", async () => {
    const id = await added();
    await optOutTarget(db, candidateId, id);
    const other = await sameCompanyApplication();
    expect(
      await addOutreachTarget(
        db,
        target({ applicationId: other, email: "Dana.Quill@Initech.example" }),
      ),
    ).toEqual({ ok: false, error: { kind: "OptedOut" } });
  });

  it("closes a note already waiting for Paul, and its draft is never read again", async () => {
    const id = await added();
    const filed = await fileOutreachDraft(db, { candidateId, note: note(id) });
    if (!filed.ok) throw new Error(filed.error.kind);
    await optOutTarget(db, candidateId, id);
    const withdrawn = await db
      .select()
      .from(approvalWithdrawal)
      .where(eq(approvalWithdrawal.requestId, filed.value.requestId));
    expect([
      withdrawn.length,
      await readOutreachDraft(db, candidateId, filed.value.requestId),
    ]).toEqual([1, null]);
  });

  it("survives a newer import of Paul's list, which only unlinks the target", async () => {
    const person = {
      firstName: "Dana",
      lastName: "Quill",
      company: "Initech",
      companyKey: "initech",
      title: null,
      connectedOn: null,
      emailDomain: null,
    };
    const list = (sha: string) =>
      setNetworkImport(db, {
        candidateId,
        kind: "linkedin",
        sha256: sha,
        skipped: 0,
        people: [person],
      });
    await list("a".repeat(64));
    const [contact] = await db.select().from(networkContact);
    const id = await added({ contactId: contact?.id ?? null, knownFrom: "linkedin" });
    await optOutTarget(db, candidateId, id);
    await list("b".repeat(64));
    const [kept] = await readOutreachTargets(db, candidateId, applicationId);
    expect([kept?.id, kept?.contactId, kept?.optedOut]).toEqual([id, null, true]);
  });
});

describe("closing what was filed (NS-538)", () => {
  it("withdraws a forgotten target's waiting note, so nothing approvable is left behind", async () => {
    const id = await added();
    const filed = await fileOutreachDraft(db, { candidateId, note: note(id) });
    if (!filed.ok) throw new Error(filed.error.kind);
    await forgetOutreachTarget(db, candidateId, id);
    const withdrawn = await db
      .select()
      .from(approvalWithdrawal)
      .where(eq(approvalWithdrawal.requestId, filed.value.requestId));
    expect(withdrawn.length).toBe(1);
  });

  it("keeps a forgotten target's note in the day's count", async () => {
    const first = await added();
    await fileOutreachDraft(db, { candidateId, note: note(first) });
    await forgetOutreachTarget(db, candidateId, first);
    const results: string[] = [];
    for (let i = 1; i <= MAX_OUTREACH_PER_DAY; i += 1) {
      const to = `p${i}@co${i}.example`;
      const id = await added({ applicationId: await ownCompanyApplication(i), email: to });
      const filed = await fileOutreachDraft(db, { candidateId, note: note(id, { to }) });
      results.push(filed.ok ? "filed" : filed.error.kind);
    }
    expect(results).toEqual([...Array(MAX_OUTREACH_PER_DAY - 1).fill("filed"), "DailyLimit"]);
  });

  it("names the fields it can't store, never their values", async () => {
    expect(
      await addOutreachTarget(
        db,
        target({ email: "x@a.example>,y@b.example", firstName: "", lastName: "" }),
      ),
    ).toEqual({ ok: false, error: { kind: "InvalidTarget", fields: ["email", "name"] } });
  });
});

describe("one person, many applications (NS-538, ADR-0085 item 5)", () => {
  it("stops notes to an address on every application once it opts out on one", async () => {
    const first = await added();
    const second = await added({ applicationId: await sameCompanyApplication() });
    const waiting = await fileOutreachDraft(db, { candidateId, note: note(second) });
    await optOutTarget(db, candidateId, first);
    expect([
      await fileOutreachDraft(db, {
        candidateId,
        note: note(second, { body: "Hi Dana, a new note." }),
      }),
      waiting.ok ? await readOutreachDraft(db, candidateId, waiting.value.requestId) : "unfiled",
      (await readOutreachTargets(db, candidateId, applicationId)).map((t) => t.optedOut),
    ]).toEqual([{ ok: false, error: { kind: "OptedOut" } }, null, [true]]);
  });
});

describe("filing safely (NS-538)", () => {
  it("files the same note twice as one request, one draft and one feed line", async () => {
    const id = await added();
    const a = await fileOutreachDraft(db, { candidateId, note: note(id) });
    const b = await fileOutreachDraft(db, { candidateId, note: note(id) });
    expect([
      a.ok && b.ok && a.value.requestId === b.value.requestId,
      b.ok ? b.value.stored : null,
      (await db.select().from(outreachDraft)).length,
      (await events()).filter((e) => e.type === "outreach.drafted").length,
    ]).toEqual([true, false, 1, 1]);
  });

  it("answers a replay of the day's last note, never with the day's limit", async () => {
    const results: string[] = [];
    let last = { id: "", to: "" };
    for (let i = 0; i < MAX_OUTREACH_PER_DAY; i += 1) {
      const to = `p${i}@co${i}.example`;
      const id = await added({ applicationId: await ownCompanyApplication(i), email: to });
      last = { id, to };
      await fileOutreachDraft(db, { candidateId, note: note(id, { to }) });
    }
    const replay = await fileOutreachDraft(db, {
      candidateId,
      note: note(last.id, { to: last.to }),
    });
    results.push(replay.ok ? "replayed" : replay.error.kind);
    expect(results).toEqual(["replayed"]);
  });

  it("keeps a different note waiting while one is, and takes one after Paul turns it down", async () => {
    const id = await added();
    const first = await fileOutreachDraft(db, { candidateId, note: note(id) });
    const blocked = await fileOutreachDraft(db, {
      candidateId,
      note: note(id, { body: "Hi Dana, another." }),
    });
    if (!first.ok) throw new Error(first.error.kind);
    await decideApprovals(db, {
      candidateId,
      requestIds: [first.value.requestId],
      decision: "reject",
      reason: "not now",
    });
    const after = await fileOutreachDraft(db, {
      candidateId,
      note: note(id, { body: "Hi Dana, another." }),
    });
    expect([
      blocked.ok ? "filed" : blocked.error.kind,
      after.ok ? "filed" : after.error.kind,
    ]).toEqual(["SubjectAlreadyRequested", "filed"]);
  });
});

describe("guessed addresses (NS-538, ADR-0085 item 2)", () => {
  it("takes a guess only as code builds it from a domain Paul saved for the company", async () => {
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "initech.example",
      action: "add",
    });
    expect([
      await addOutreachTarget(
        db,
        target({ emailSource: "pattern", email: "dquill@initech.example" }),
      ),
      await addOutreachTarget(
        db,
        target({ emailSource: "pattern", email: "dana.quill@globex.example" }),
      ),
      (await addOutreachTarget(db, target({ emailSource: "pattern" }))).ok,
    ]).toEqual([
      { ok: false, error: { kind: "NotAGuess" } },
      { ok: false, error: { kind: "NotAGuess" } },
      true,
    ]);
  });
});

describe("the tables' guards (NS-538)", () => {
  it("lets a target opt out once and change nothing else", async () => {
    const id = await added();
    const rename = await sqlState(
      db
        .update(outreachTarget)
        .set({ email: "x@initech.example" })
        .where(eq(outreachTarget.id, id)),
    );
    const results = [
      await optOutTarget(db, candidateId, id),
      await optOutTarget(db, candidateId, id),
    ];
    const clear = await sqlState(
      db.update(outreachTarget).set({ optedOutAt: null }).where(eq(outreachTarget.id, id)),
    );
    expect([rename, results, clear]).toEqual(["23001", ["opted_out", "already"], "23001"]);
  });

  it("refuses to link a target to someone else on Paul's list", async () => {
    const id = await added();
    const state = await sqlState(
      db.execute(sql`update outreach_target set contact_id = gen_random_uuid() where id = ${id}`),
    );
    expect(state).toBe("23001");
  });

  it("refuses to change a stored note, or to truncate either table", async () => {
    const id = await added();
    await fileOutreachDraft(db, { candidateId, note: note(id) });
    expect([
      await sqlState(db.update(outreachDraft).set({ body: "Changed." })),
      await sqlState(db.execute(sql`TRUNCATE outreach_draft`)),
      await sqlState(db.execute(sql`TRUNCATE outreach_target CASCADE`)),
    ]).toEqual(["23001", "23001", "23001"]);
  });

  it("refuses a pattern guess labelled as verified", async () => {
    const id = await added();
    const state = await sqlState(
      db.execute(sql`insert into outreach_target (candidate_id, application_id, first_name, last_name, role, known_from, email, email_status, email_source)
        values (${candidateId}, ${applicationId}, 'Sam', 'Lee', 'recruiter', 'none', 'sam@initech.example', 'verified', 'pattern')`),
    );
    expect([id.length, state]).toEqual([36, "23514"]);
  });
});
