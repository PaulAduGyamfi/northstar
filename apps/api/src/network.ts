import type { ForgetScope, KnownPerson, NetworkKindDb, NetworkPersonInput } from "@northstar/db";
import { type ApplicationStatus, isTerminal } from "@northstar/domain";
import { NETWORK_CODES, NETWORK_KINDS, networkCompanyKey, parseNetwork } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { uploadName } from "./resume-upload.js";

// "People you know" (NS-531, OUT-003, ADR-0082): Paul's own LinkedIn `Connections.csv` or a
// contacts CSV, read by `parseNetwork` and stored only when every row passes (a file with any bad
// row stores nothing), and the people at a job's company for "Ask for a warm referral first".
// Session only, the candidate's own. A refusal names line, column and code, never a value, a
// header or the file's name. Names, companies and titles go only into these answers: spans carry
// kinds, counts and codes. bin.ts wires packages/db; tests fake it.

// LinkedIn's limit of 30,000 connections is about 4 MB; nothing bigger is one of these exports.
export const MAX_NETWORK_CHARS = 6_000_000;
const NETWORK_MAX_BODY = MAX_NETWORK_CHARS * 4 + 4096;
export const MAX_PROBLEMS_SHOWN = 50;
// How many people a job's card and each company on the settings page show; the rest are counted.
export const PEOPLE_SHOWN = 10;
// How many companies the settings page looks at, and how many former colleagues it lists.
export const COMPANIES_LOOKED_AT = 30;
export const FORMER_SHOWN = 50;

export type PeopleFound = { people: KnownPerson[]; total: number };

// The database reads the warm paths are built from; bin.ts passes packages/db's.
export type NetworkReadDeps = {
  // The job's company name (null for a draft without one, or a job that isn't the candidate's).
  jobCompany: (jobId: string) => Promise<{ found: boolean; company: string | null }>;
  peopleAtJob: (jobId: string, companyKey: string | null, limit: number) => Promise<PeopleFound>;
  peopleAtCompanies: (keys: string[], limit: number) => Promise<PeopleFound>;
  // Paul's past employers from his official record (not his current job).
  employers: () => Promise<string[]>;
  // His applications, with their id, job, company and status.
  applications: () => Promise<
    { applicationId: string; jobId: string; company: string | null; status: ApplicationStatus }[]
  >;
};

// The statuses Applications' Queue view lists (NS-570): being prepared, waiting for Paul's OK, or
// stopped for him. Only these are counted, so sent applications never crowd a queued one out of
// COMPANIES_LOOKED_AT.
const IN_QUEUE_VIEW = new Set<ApplicationStatus>([
  "queued",
  "package_ready",
  "awaiting_approval",
  "needs_human",
]);

// Applications Northstar hasn't started on yet, or that have ended, have no one to ask.
const NOT_STARTED = new Set<ApplicationStatus>(["discovered", "scored"]);

export function networkReads(deps: NetworkReadDeps) {
  const employerKeys = async () =>
    new Set((await deps.employers()).map(networkCompanyKey).filter((k) => k !== null));
  return {
    // The people at one job's company, and whether Paul worked there too; null when the job
    // isn't his.
    atJob: async (jobId: string): Promise<(PeopleFound & { workedThere: boolean }) | null> => {
      const job = await deps.jobCompany(jobId);
      if (!job.found) return null;
      const key = networkCompanyKey(job.company);
      const found = await deps.peopleAtJob(jobId, key, PEOPLE_SHOWN);
      const workedThere = key !== null && (await employerKeys()).has(key);
      return { ...found, workedThere };
    },
    // People at the companies of applications that haven't ended, one entry per company (by key)
    // that has anyone, in the order the applications came.
    atApplications: async () => {
      const seen = new Set<string>();
      const companies: { company: string; jobId: string; key: string }[] = [];
      for (const a of await deps.applications()) {
        if (isTerminal(a.status) || NOT_STARTED.has(a.status)) continue;
        const key = networkCompanyKey(a.company);
        if (key === null || a.company === null || seen.has(key)) continue;
        seen.add(key);
        companies.push({ company: a.company, jobId: a.jobId, key });
        if (companies.length >= COMPANIES_LOOKED_AT) break;
      }
      const found = await Promise.all(
        companies.map(async (c) => ({
          company: c.company,
          jobId: c.jobId,
          ...(await deps.peopleAtJob(c.jobId, c.key, PEOPLE_SHOWN)),
        })),
      );
      return found.filter((c) => c.total > 0);
    },
    // How many people Paul knows at each queued application's company (NS-570): one read per
    // company key, with the first application's job (as atApplications reads), counts only, and
    // only applications with anyone there. Never names: the queue shows a count. Two jobs whose
    // company rows share a key but not their saved email domains share the first one's count.
    atQueue: async (): Promise<{ applicationId: string; people: number }[]> => {
      const byKey = new Map<string, { jobId: string; applications: string[] }>();
      for (const a of await deps.applications()) {
        if (!IN_QUEUE_VIEW.has(a.status)) continue;
        const key = networkCompanyKey(a.company);
        if (key === null) continue;
        const known = byKey.get(key);
        if (known !== undefined) known.applications.push(a.applicationId);
        else if (byKey.size < COMPANIES_LOOKED_AT) {
          byKey.set(key, { jobId: a.jobId, applications: [a.applicationId] });
        }
      }
      const found = await Promise.all(
        [...byKey].map(async ([key, c]) => ({
          c,
          // A limit of 0: the total only, no rows.
          total: (await deps.peopleAtJob(c.jobId, key, 0)).total,
        })),
      );
      return found.flatMap(({ c, total }) =>
        total > 0 ? c.applications.map((applicationId) => ({ applicationId, people: total })) : [],
      );
    },
    // People who now work at one of Paul's employers: likely former colleagues.
    formerColleagues: async (): Promise<PeopleFound> =>
      deps.peopleAtCompanies([...(await employerKeys())], FORMER_SHOWN),
  };
}

export type NetworkPorts = {
  lists: () => Promise<
    { kind: NetworkKindDb; people: number; skipped: number; importedAt: Date }[]
  >;
  save: (input: {
    kind: NetworkKindDb;
    sha256: string;
    skipped: number;
    people: NetworkPersonInput[];
  }) => Promise<{ status: "imported" | "unchanged"; people: number }>;
  forget: (what: ForgetScope) => Promise<number>;
} & ReturnType<typeof networkReads>;

const Person = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  company: z.string().nullable(),
  title: z.string().nullable(),
  kind: z.enum(NETWORK_KINDS),
  // YYYY-MM-DD from LinkedIn; the page says it in words.
  connectedOn: z.string().nullable(),
});

const People = z.object({ people: z.array(Person), total: z.number().int().min(0) });

export const NetworkView = z.object({
  lists: z.array(
    z.object({
      kind: z.enum(NETWORK_KINDS),
      people: z.number().int().min(0),
      skipped: z.number().int().min(0),
      importedAt: z.string(),
    }),
  ),
  atApplications: z.array(People.extend({ company: z.string(), jobId: z.string() })),
  former: People,
});

export const WarmPaths = People.extend({ workedThere: z.boolean() });

export const NetworkProblemBody = z.object({
  line: z.number().int().min(0).nullable(),
  code: z.enum(NETWORK_CODES),
  column: z.enum(["name", "company", "title", "connected_on", "email"]).nullable(),
});

export const NetworkImportBody = z.object({
  outcome: z.enum(["imported", "unchanged", "refused"]),
  kind: z.enum(NETWORK_KINDS).nullable(),
  people: z.number().int().min(0),
  skipped: z.number().int().min(0),
  problems: z.array(NetworkProblemBody).max(MAX_PROBLEMS_SHOWN),
  moreProblems: z.number().int().min(0),
});

const Forget = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("one"), id: z.string().uuid() }),
  z.object({ scope: z.literal("list"), kind: z.enum(NETWORK_KINDS) }),
  z.object({ scope: z.literal("all") }),
]);

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

// Fields one by one, so nothing else a row may carry ever reaches the browser.
const shown = (p: KnownPerson) => ({
  id: p.id,
  firstName: p.firstName,
  lastName: p.lastName,
  company: p.company,
  title: p.title,
  kind: p.kind,
  connectedOn: p.connectedOn,
});

export function networkEndpoints(ports: NetworkPorts): AnyEndpoint[] {
  const view = endpoint({
    method: "GET",
    path: "/network",
    auth: "session",
    input: z.object({}),
    output: NetworkView,
    handler: async (_input, { span }) => {
      try {
        const [lists, atApplications, former] = await Promise.all([
          ports.lists(),
          ports.atApplications(),
          ports.formerColleagues(),
        ]);
        span.setAttribute("northstar.network.lists", lists.length);
        span.setAttribute("northstar.network.companies", atApplications.length);
        return {
          ok: true,
          body: {
            lists: lists.map((l) => ({ ...l, importedAt: l.importedAt.toISOString() })),
            atApplications: atApplications.map((c) => ({
              company: c.company,
              jobId: c.jobId,
              people: c.people.map(shown),
              total: c.total,
            })),
            former: { people: former.people.map(shown), total: former.total },
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  // "You know N people there" on the queue (NS-570, OUT-003): ids and counts only.
  const atQueue = endpoint({
    method: "GET",
    path: "/network/queue",
    auth: "session",
    input: z.object({}),
    output: z.object({
      warm: z.array(z.object({ applicationId: z.string(), people: z.number().int().positive() })),
    }),
    handler: async (_input, { span }) => {
      try {
        const warm = await ports.atQueue();
        span.setAttribute("northstar.network.queue_warm", warm.length);
        return { ok: true, body: { warm } };
      } catch {
        return unavailable;
      }
    },
  });

  const atJob = endpoint({
    method: "GET",
    path: "/network/job",
    auth: "session",
    input: z.object({ id: z.string().uuid() }),
    output: WarmPaths,
    handler: async ({ id }, { span }) => {
      try {
        const found = await ports.atJob(id);
        if (found === null) return { ok: false, status: 404, error: "not_found" } as const;
        span.setAttribute("northstar.network.found", found.total);
        return {
          ok: true,
          body: {
            people: found.people.map(shown),
            total: found.total,
            workedThere: found.workedThere,
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/network/import",
    auth: "session",
    maxBodyBytes: NETWORK_MAX_BODY,
    input: z.object({
      fileName: z.string().min(1).max(255),
      text: z.string().max(MAX_NETWORK_CHARS),
    }),
    output: NetworkImportBody,
    handler: async ({ fileName, text }, { span }) => {
      const refuse = (error: string) => {
        span.setAttribute("northstar.network.outcome", error);
        return { ok: false as const, status: 400 as const, error };
      };
      const name = uploadName(fileName);
      if (name === null) return refuse("file_name");
      // Both exports are CSV files; anything else would read as nonsense.
      if (!name.toLowerCase().endsWith(".csv")) return refuse("file_type");
      if (text.trim() === "") return refuse("empty");
      const parsed = parseNetwork(text);
      if (!parsed.ok) {
        span.setAttribute("northstar.network.outcome", "refused");
        span.setAttribute("northstar.network.problems", parsed.problems.length);
        const problems = parsed.problems.slice(0, MAX_PROBLEMS_SHOWN);
        return {
          ok: true,
          body: {
            outcome: "refused" as const,
            kind: null,
            people: 0,
            skipped: 0,
            problems,
            moreProblems: parsed.problems.length - problems.length,
          },
        };
      }
      try {
        const result = await ports.save({
          kind: parsed.kind,
          sha256: parsed.sha256,
          skipped: parsed.skipped,
          people: parsed.people,
        });
        span.setAttribute("northstar.network.outcome", result.status);
        span.setAttribute("northstar.network.kind", parsed.kind);
        span.setAttribute("northstar.network.people", result.people);
        return {
          ok: true,
          body: {
            outcome: result.status,
            kind: parsed.kind,
            people: result.people,
            skipped: parsed.skipped,
            problems: [],
            moreProblems: 0,
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  const forget = endpoint({
    method: "POST",
    path: "/network/forget",
    auth: "session",
    input: Forget,
    output: z.object({ forgotten: z.number().int().min(0) }),
    handler: async (input, { span }) => {
      span.setAttribute("northstar.network.scope", input.scope);
      try {
        const what: ForgetScope =
          input.scope === "one"
            ? { scope: "one", contactId: input.id }
            : input.scope === "list"
              ? { scope: "list", kind: input.kind }
              : { scope: "all" };
        const forgotten = await ports.forget(what);
        span.setAttribute("northstar.network.forgotten", forgotten);
        return { ok: true, body: { forgotten } };
      } catch {
        return unavailable;
      }
    },
  });

  return [view, atQueue, atJob, save, forget];
}
