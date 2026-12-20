import { randomUUID } from "node:crypto";
import { type CandidateId, CONTACT_ROLE_TIERS, tierPattern } from "@northstar/domain";
import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { networkContact, networkImport } from "./network-schema.js";
import { forgetTargetsOfContacts } from "./outreach-write.js";
import { inSpan } from "./resilience-event.js";
import { candidate, domainEvent, job } from "./schema.js";

// The people Paul knows (NS-531, OUT-003, ADR-0082): the only writer of network_import and
// network_contact. Other people's names, companies and titles live in those two tables only:
// events and spans carry the list's kind, counts and fixed codes, never a name, company, title or
// domain. Forgetting is a real DELETE (the tables' trigger refuses UPDATE and TRUNCATE only).

export type NetworkKindDb = "linkedin" | "contacts";

export type NetworkPersonInput = {
  firstName: string;
  lastName: string;
  company: string | null;
  companyKey: string | null;
  title: string | null;
  connectedOn: string | null;
  emailDomain: string | null;
};

export type KnownPerson = {
  id: string;
  firstName: string;
  lastName: string;
  company: string | null;
  title: string | null;
  connectedOn: string | null;
  kind: NetworkKindDb;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// One insert holds at most this many people: 7 columns each stays far under Postgres's limit of
// 65,535 parameters a statement.
const CHUNK = 1_000;

// The candidate's row lock: imports and forgets for one candidate happen one at a time.
async function lockCandidate(tx: Tx, candidateId: CandidateId): Promise<void> {
  await tx
    .select({ id: candidate.id })
    .from(candidate)
    .where(eq(candidate.id, candidateId))
    .for("update");
}

async function recordNetworkEvent(
  tx: Pick<Db, "insert">,
  candidateId: CandidateId,
  type: "network.imported" | "network.forgotten",
  reason: string,
  payload: Record<string, string | number>,
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId,
    aggregate: `candidate:${candidateId}`,
    type,
    // Paul's own click in the app.
    actor: "user",
    // Numbers and fixed words only: the feed shows it as written.
    reason,
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    // Every import and forget is its own act.
    idempotencyKey: `${type}:${randomUUID()}`,
    occurredAt: new Date(),
  });
}

const peopleWord = (n: number) => (n === 1 ? "1 person" : `${n} people`);

// Replaces this kind's list with the file's people, or changes nothing when the same file (by
// SHA-256) is the current list.
export async function setNetworkImport(
  db: Db,
  input: {
    candidateId: CandidateId;
    kind: NetworkKindDb;
    sha256: string;
    skipped: number;
    people: NetworkPersonInput[];
  },
): Promise<{ status: "imported" | "unchanged"; people: number }> {
  return inSpan(
    "network.import",
    { "northstar.network.kind": input.kind, "northstar.network.people": input.people.length },
    () =>
      db.transaction(async (tx) => {
        await lockCandidate(tx, input.candidateId);
        const mine = and(
          eq(networkImport.candidateId, input.candidateId),
          eq(networkImport.kind, input.kind),
        );
        const [current] = await tx
          .select({ sha: networkImport.sha256 })
          .from(networkImport)
          .where(mine);
        if (current?.sha === input.sha256) {
          return { status: "unchanged", people: input.people.length } as const;
        }
        // The old list's people go with it (ON DELETE CASCADE).
        await tx.delete(networkImport).where(mine);
        const [created] = await tx
          .insert(networkImport)
          .values({
            candidateId: input.candidateId,
            kind: input.kind,
            sha256: input.sha256,
            skipped: input.skipped,
          })
          .returning({ id: networkImport.id });
        if (!created) throw new Error("NetworkImportNotStored");
        for (let i = 0; i < input.people.length; i += CHUNK) {
          await tx.insert(networkContact).values(
            input.people.slice(i, i + CHUNK).map((p) => ({
              ...p,
              candidateId: input.candidateId,
              importId: created.id,
            })),
          );
        }
        await recordNetworkEvent(
          tx,
          input.candidateId,
          "network.imported",
          `Imported ${peopleWord(input.people.length)} you know`,
          { kind: input.kind, people: input.people.length, skipped: input.skipped },
        );
        return { status: "imported", people: input.people.length } as const;
      }),
  );
}

// What each list holds: its kind, how many people, how many rows were left out, and when.
export async function readNetworkLists(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<{ kind: NetworkKindDb; people: number; skipped: number; importedAt: Date }[]> {
  const rows = await db
    .select({
      kind: networkImport.kind,
      skipped: networkImport.skipped,
      importedAt: networkImport.createdAt,
      people: count(networkContact.id),
    })
    .from(networkImport)
    .leftJoin(networkContact, eq(networkContact.importId, networkImport.id))
    .where(eq(networkImport.candidateId, candidateId))
    .groupBy(networkImport.id)
    .orderBy(asc(networkImport.kind));
  return rows.map((r) => ({ ...r, kind: r.kind as NetworkKindDb }));
}

const personFields = {
  id: networkContact.id,
  firstName: networkContact.firstName,
  lastName: networkContact.lastName,
  company: networkContact.company,
  title: networkContact.title,
  connectedOn: networkContact.connectedOn,
  kind: networkImport.kind,
};

// Hiring influence by title (NS-588): CONTACT_ROLE_TIERS as one CASE, each tier's words one bound
// regex parameter on whole words (`\m…\M`), case-insensitive, highest tier first. A title the list
// doesn't know, or no title, is 0. The plain-code twin is `contactRoleWeight` (a parity test).
const contactRoleSql = sql.join(
  [
    sql`CASE`,
    ...CONTACT_ROLE_TIERS.map(
      (tier) =>
        sql`WHEN ${networkContact.title} ~* ${`\\m(?:${tierPattern(tier)})\\M`} THEN ${tier.weight}`,
    ),
    sql`ELSE 0 END`,
  ],
  sql` `,
);

// The strongest people to ask first: hiring influence, then how recently Paul connected (undated
// last), then name, so the limit keeps the best and the order is stable.
const byUsefulness = [
  desc(contactRoleSql),
  sql`${networkContact.connectedOn} DESC NULLS LAST`,
  asc(networkContact.lastName),
  asc(networkContact.firstName),
  asc(networkContact.id),
];

const toPerson = (r: {
  id: string;
  firstName: string;
  lastName: string;
  company: string | null;
  title: string | null;
  connectedOn: string | null;
  kind: string;
}): KnownPerson => ({ ...r, kind: r.kind as NetworkKindDb });

// People at the job's company: their company key is the caller's `companyKey` (worked out from the
// company's name by packages/profile's rule), or their work email domain is one Paul saved for the
// job's company. At most `limit`, the strongest to ask first (`byUsefulness`), with the total.
export async function readPeopleAtJob(
  db: Pick<Db, "select">,
  input: { candidateId: CandidateId; jobId: string; companyKey: string | null; limit: number },
): Promise<{ people: KnownPerson[]; total: number }> {
  const [own] = await db
    .select({ companyId: job.companyId })
    .from(job)
    .where(and(eq(job.id, input.jobId), eq(job.candidateId, input.candidateId)));
  if (!own) return { people: [], total: 0 };
  // The company's current saved domains: the newest row per domain is an `add`.
  const domains = own.companyId
    ? sql`(SELECT d.domain FROM (SELECT DISTINCT ON (domain) domain, action FROM company_domain
        WHERE candidate_id = ${input.candidateId} AND company_id = ${own.companyId}
        ORDER BY domain, position DESC) d WHERE d.action = 'add')`
    : null;
  const matches = [
    ...(input.companyKey === null ? [] : [eq(networkContact.companyKey, input.companyKey)]),
    ...(domains === null ? [] : [sql`${networkContact.emailDomain} IN ${domains}`]),
  ];
  if (matches.length === 0) return { people: [], total: 0 };
  const where = and(eq(networkContact.candidateId, input.candidateId), or(...matches));
  const [rows, [total]] = await Promise.all([
    db
      .select(personFields)
      .from(networkContact)
      .innerJoin(networkImport, eq(networkImport.id, networkContact.importId))
      .where(where)
      .orderBy(...byUsefulness)
      .limit(input.limit),
    db.select({ n: count() }).from(networkContact).where(where),
  ]);
  return { people: rows.map(toPerson), total: total?.n ?? 0 };
}

// People whose company key is one of `keys` (Paul's past employers), at most `limit`, the
// strongest to ask first (`byUsefulness`), with the total.
export async function readPeopleAtCompanies(
  db: Pick<Db, "select">,
  input: { candidateId: CandidateId; keys: string[]; limit: number },
): Promise<{ people: KnownPerson[]; total: number }> {
  if (input.keys.length === 0) return { people: [], total: 0 };
  const where = and(
    eq(networkContact.candidateId, input.candidateId),
    inArray(networkContact.companyKey, input.keys),
  );
  const [rows, [total]] = await Promise.all([
    db
      .select(personFields)
      .from(networkContact)
      .innerJoin(networkImport, eq(networkImport.id, networkContact.importId))
      .where(where)
      .orderBy(...byUsefulness)
      .limit(input.limit),
    db.select({ n: count() }).from(networkContact).where(where),
  ]);
  return { people: rows.map(toPerson), total: total?.n ?? 0 };
}

export type ForgetScope =
  | { scope: "one"; contactId: string }
  | { scope: "list"; kind: NetworkKindDb }
  | { scope: "all" };

// Forgets one person, one list or everyone: their rows are deleted. Answers how many people were
// forgotten (0 when there was nothing to forget, which records nothing).
export async function forgetNetwork(
  db: Db,
  candidateId: CandidateId,
  what: ForgetScope,
): Promise<number> {
  return inSpan("network.forget", { "northstar.network.scope": what.scope }, (span) =>
    db.transaction(async (tx) => {
      await lockCandidate(tx, candidateId);
      let forgotten: number;
      // The outreach targets made from these people go with them (ADR-0085 item 3); replacing a
      // list only unlinks them.
      const forgetting = await tx
        .select({ id: networkContact.id })
        .from(networkContact)
        .innerJoin(networkImport, eq(networkImport.id, networkContact.importId))
        .where(
          and(
            eq(networkContact.candidateId, candidateId),
            what.scope === "one" ? eq(networkContact.id, what.contactId) : undefined,
            what.scope === "list" ? eq(networkImport.kind, what.kind) : undefined,
          ),
        );
      await forgetTargetsOfContacts(
        tx,
        candidateId,
        forgetting.map((c) => c.id),
      );
      if (what.scope === "one") {
        const gone = await tx
          .delete(networkContact)
          .where(
            and(eq(networkContact.candidateId, candidateId), eq(networkContact.id, what.contactId)),
          )
          .returning({ id: networkContact.id });
        forgotten = gone.length;
      } else {
        const lists = and(
          eq(networkImport.candidateId, candidateId),
          ...(what.scope === "list" ? [eq(networkImport.kind, what.kind)] : []),
        );
        const [people] = await tx
          .select({ n: count(networkContact.id) })
          .from(networkImport)
          .leftJoin(networkContact, eq(networkContact.importId, networkImport.id))
          .where(lists);
        const gone = await tx
          .delete(networkImport)
          .where(lists)
          .returning({ id: networkImport.id });
        forgotten = gone.length === 0 ? 0 : (people?.n ?? 0);
      }
      span.setAttribute("northstar.network.forgotten", forgotten);
      if (forgotten > 0) {
        await recordNetworkEvent(
          tx,
          candidateId,
          "network.forgotten",
          `Forgot ${peopleWord(forgotten)} you know`,
          { scope: what.scope, count: forgotten },
        );
      }
      return forgotten;
    }),
  );
}
