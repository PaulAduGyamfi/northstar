import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CandidateId, FOOTPRINT_SITE_KEYS, type FootprintEntry } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { profileFootprint } from "./footprint-schema.js";
import { readFootprint, setFootprint } from "./footprint-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// The profile footprint checklist (NS-555). Invented profile links only.

const RESTRICT_VIOLATION = "23001";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});

afterEach(async () => {
  await close();
});

const GITHUB: FootprintEntry = {
  site: "github",
  status: "exists",
  link: "https://github.com/example-dev",
};
const set = (entry: FootprintEntry, who = candidateId) =>
  setFootprint(db, { candidateId: who, entry });

describe("setFootprint and readFootprint", () => {
  it("reads nothing before anything is saved", async () => {
    expect(await readFootprint(db, candidateId)).toEqual([]);
  });

  it("stores a site once, however often the same status and link are saved", async () => {
    const first = await set(GITHUB);
    const again = await set({ ...GITHUB });
    expect([
      first,
      again,
      await readFootprint(db, candidateId),
      (await db.select({ id: profileFootprint.id }).from(profileFootprint)).length,
    ]).toEqual([{ ok: true, saved: true }, { ok: true, saved: false }, [GITHUB], 1]);
  });

  it("makes the newest status and link of each site current", async () => {
    await set(GITHUB);
    await set({ ...GITHUB, status: "optimized" });
    await set({ site: "linkedin", status: "exists", link: "https://www.linkedin.com/in/x" });
    await set({ site: "linkedin", status: "missing", link: null });
    expect(await readFootprint(db, candidateId)).toEqual([
      { ...GITHUB, status: "optimized" },
      { site: "linkedin", status: "missing", link: null },
    ]);
  });

  it("keeps each candidate's list to that candidate", async () => {
    await set(GITHUB);
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect(await readFootprint(db, other)).toEqual([]);
  });

  it("refuses a link on another site by code, storing nothing", async () => {
    const result = await set({ ...GITHUB, link: "https://gitlab.example/x" });
    expect([result, await readFootprint(db, candidateId)]).toEqual([
      { ok: false, problem: "link_host" },
      [],
    ]);
  });

  it("writes an event with the site and status, never the link", async () => {
    await set(GITHUB);
    const [event] = await db
      .select({ type: domainEvent.type, payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.footprint_set"));
    expect(event).toEqual({
      type: "profile.footprint_set",
      payload: { site: "github", status: "exists" },
      reason: "You updated where recruiters can find you",
    });
  });
});

describe("a failed save", () => {
  it("throws fixed words with no cause, never the link", async () => {
    // A candidate that doesn't exist trips the foreign key inside the write.
    const nobody = CandidateId.parse("00000000-0000-4000-8000-000000000000");
    const error = await set(GITHUB, nobody).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect([error?.message, error?.cause, String(error).includes("example-dev")]).toEqual([
      "profile.footprint_set failed",
      undefined,
      false,
    ]);
  });
});

describe("the table", () => {
  it("refuses to change a saved row", async () => {
    await set(GITHUB);
    const state = await sqlState(
      db.execute(sql`UPDATE profile_footprint SET status = 'optimized'`),
    );
    expect(state).toBe(RESTRICT_VIOLATION);
  });

  it("refuses to delete a saved row", async () => {
    await set(GITHUB);
    expect(await sqlState(db.execute(sql`DELETE FROM profile_footprint`))).toBe(RESTRICT_VIOLATION);
  });

  it("refuses to empty the table", async () => {
    await set(GITHUB);
    expect(await sqlState(db.execute(sql`TRUNCATE profile_footprint`))).toBe(RESTRICT_VIOLATION);
  });

  it("refuses a link on a missing site in the database too", async () => {
    const state = await sqlState(
      db.insert(profileFootprint).values({
        candidateId,
        site: "github",
        status: "missing",
        link: "https://github.com/x",
      }),
    );
    expect(state).toBe("23514");
  });

  it("lists exactly the domain's sites in its CHECK", () => {
    const migration = readFileSync(
      join(import.meta.dirname, "..", "migrations", "0196_profile_footprint.sql"),
      "utf8",
    );
    const list = /"profile_footprint_site_valid" CHECK \([^)]*IN \(([^)]*)\)/.exec(migration)?.[1];
    expect(list?.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([
      ...FOOTPRINT_SITE_KEYS,
    ]);
  });
});
