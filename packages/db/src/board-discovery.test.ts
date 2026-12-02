import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { boardDiscovery, candidate, companyWatch, domainEvent } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";
import {
  addWatch,
  discoverBoard,
  listWatches,
  readKnownBoards,
  removeWatch,
} from "./watch-write.js";

// Automatic company discovery (NS-317 slice 1): a board a posting named joins the watchlist by
// itself, at most a few a day, and never again once Paul removed it. Invented companies only.

const NOW = new Date("2026-12-02T12:00:00Z");
const board = (name: string) =>
  ({ ats: "lever", board: name, url: `https://jobs.lever.co/${name}` }) as const;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
});

afterEach(async () => {
  await close();
});

const discover = (name: string, dailyCap = 10) =>
  discoverBoard(db, { candidateId, board: board(name), dailyCap, now: NOW });

describe("discoverBoard (NS-317)", () => {
  it("adds a found board at tier 3, marked as Northstar's, due at once, with one event", async () => {
    expect(await discover("initech")).toBe("added");
    const [w] = await listWatches(db, candidateId);
    expect([w?.ats, w?.board, w?.tier, w?.origin, w?.nextPollAt.toISOString()]).toEqual([
      "lever",
      "initech",
      3,
      "northstar",
      NOW.toISOString(),
    ]);
    const evs = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "source.discovered"));
    expect(evs.map((e) => [e.actor, e.payload])).toEqual([["system", { ats: "lever", tier: 3 }]]);
  });

  it("adds the same board once, however many postings name it", async () => {
    expect([await discover("initech"), await discover("initech")]).toEqual(["added", "known"]);
    expect(await db.select().from(companyWatch)).toHaveLength(1);
  });

  it("never adds a board again after Paul removed it", async () => {
    await discover("initech");
    const [w] = await listWatches(db, candidateId);
    if (!w) throw new Error("no watch");
    await removeWatch(db, { candidateId, watchId: w.id, now: NOW });
    expect(await discover("initech")).toBe("known");
    expect(await listWatches(db, candidateId)).toEqual([]);
  });

  it("leaves a board Paul watches alone, and remembers it for after he removes it", async () => {
    const mine = await addWatch(db, {
      candidateId,
      now: NOW,
      watch: { ...board("initech"), tier: 1 },
    });
    expect(await discover("initech")).toBe("already_watched");
    expect((await listWatches(db, candidateId)).map((w) => [w.tier, w.origin])).toEqual([
      [1, "paul"],
    ]);
    await removeWatch(db, { candidateId, watchId: mine.id, now: NOW });
    expect(await discover("initech")).toBe("known");
  });

  it("stops at the daily cap and stores nothing for a capped board", async () => {
    expect([await discover("a", 2), await discover("b", 2), await discover("c", 2)]).toEqual([
      "added",
      "added",
      "capped",
    ]);
    expect((await db.select().from(boardDiscovery)).map((r) => r.board).sort()).toEqual(["a", "b"]);
  });

  it("counts only boards it added toward the cap", async () => {
    await addWatch(db, { candidateId, now: NOW, watch: { ...board("mine"), tier: 1 } });
    expect([await discover("mine", 1), await discover("new", 1)]).toEqual([
      "already_watched",
      "added",
    ]);
  });

  it("keeps the discovery log append-only and the origin to its two values", async () => {
    await discover("initech");
    expect(await sqlState(db.update(boardDiscovery).set({ added: false }))).toBe("23001");
    expect(await sqlState(db.delete(boardDiscovery))).toBe("23001");
    expect(
      await sqlState(
        db.insert(companyWatch).values({ candidateId, ...board("x"), tier: 3, origin: "someone" }),
      ),
    ).toBe("23514");
  });
});

describe("readKnownBoards (NS-330)", () => {
  it("names every board discovery logged and every board watched, removed ones included", async () => {
    await discover("found");
    await addWatch(db, { candidateId, now: NOW, watch: { ...board("mine"), tier: 1 } });
    const found = (await listWatches(db, candidateId)).find((w) => w.board === "found");
    if (found) await removeWatch(db, { candidateId, watchId: found.id, now: NOW });
    expect([...(await readKnownBoards(db, candidateId))].sort()).toEqual([
      "lever:found",
      "lever:mine",
    ]);
  });
});
