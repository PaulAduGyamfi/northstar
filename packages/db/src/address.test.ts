import { CandidateId, type PostalAddress } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { profileAddress } from "./address-schema.js";
import { readAddress, setAddress } from "./address-write.js";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Paul's postal address (NS-391, decision 5). An invented street and town only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";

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

const ADDRESS: PostalAddress = {
  country: "United States",
  addressLine1: "1 Example Way",
  addressLine2: null,
  city: "Testville",
  region: "NY",
  postalCode: "00000",
  county: null,
};
const set = (address: PostalAddress, who = candidateId) =>
  setAddress(db, { candidateId: who, address });

describe("setAddress and readAddress", () => {
  it("reads nothing before Paul sets his address", async () => {
    expect(await readAddress(db, candidateId)).toBeNull();
  });

  it("stores the address once, however often the same one is saved", async () => {
    const first = await set(ADDRESS);
    const again = await set({ ...ADDRESS });
    expect([
      first,
      again,
      await readAddress(db, candidateId),
      (await db.select({ id: profileAddress.id }).from(profileAddress)).length,
    ]).toEqual([
      { ok: true, value: { saved: true } },
      { ok: true, value: { saved: false } },
      ADDRESS,
      1,
    ]);
  });

  it("makes the newest address current, its optional lines included", async () => {
    await set({ ...ADDRESS, addressLine2: "Unit 2", county: "Test County" });
    await set(ADDRESS);
    expect(await readAddress(db, candidateId)).toEqual(ADDRESS);
  });

  it("trims each field", async () => {
    await set({ ...ADDRESS, city: "  Testville  " });
    expect((await readAddress(db, candidateId))?.city).toBe("Testville");
  });

  it("keeps each candidate's address to that candidate", async () => {
    await set(ADDRESS);
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect(await readAddress(db, other)).toBeNull();
  });

  it("refuses bad fields by name, storing nothing", async () => {
    const results = [
      await set({ ...ADDRESS, city: " " }),
      await set({ ...ADDRESS, postalCode: "1".repeat(21) }),
      await set({ ...ADDRESS, addressLine1: "1 Example\u2028Way", county: "Te\u200bst" }),
      await set({ ...ADDRESS, region: "N\u0007Y", addressLine2: "" }),
    ];
    expect([
      results.map((r) => (r.ok ? null : r.error)),
      await readAddress(db, candidateId),
    ]).toEqual([
      [
        { kind: "InvalidAddress", fields: ["city"] },
        { kind: "InvalidAddress", fields: ["postalCode"] },
        { kind: "InvalidAddress", fields: ["addressLine1", "county"] },
        { kind: "InvalidAddress", fields: ["addressLine2", "region"] },
      ],
      null,
    ]);
  });

  it("ignores a key that isn't an address field instead of refusing with no field", async () => {
    const extra = { ...ADDRESS, planet: "Earth" } as PostalAddress;
    expect([await set(extra), await readAddress(db, candidateId)]).toEqual([
      { ok: true, value: { saved: true } },
      ADDRESS,
    ]);
  });

  it("writes an event with fixed words and the row id, never the address", async () => {
    await set(ADDRESS);
    const [event] = await db
      .select({ payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.address_set"));
    const text = JSON.stringify(event);
    expect([
      Object.keys((event?.payload as Record<string, unknown> | undefined) ?? {}),
      event?.reason,
      ["Example Way", "Testville", "United States", "00000"].some((s) => text.includes(s)),
    ]).toEqual([["addressId"], "You updated your postal address", false]);
  });

  it("is guarded by the database too: bad shapes are refused", async () => {
    const row = (over: Partial<typeof profileAddress.$inferInsert>) =>
      db.insert(profileAddress).values({ candidateId, ...ADDRESS, ...over });
    expect([
      await sqlState(row({ city: "" })),
      await sqlState(row({ postalCode: "1".repeat(21) })),
      await sqlState(row({ addressLine2: "" })),
      await sqlState(row({ addressLine1: "1 Example\nWay" })),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("refuses changing, deleting or truncating a stored address", async () => {
    await set(ADDRESS);
    expect([
      await sqlState(db.update(profileAddress).set({ city: "Other" })),
      await sqlState(db.delete(profileAddress)),
      await sqlState(db.execute(sql`truncate profile_address`)),
    ]).toEqual([RESTRICT_VIOLATION, RESTRICT_VIOLATION, RESTRICT_VIOLATION]);
  });
});
