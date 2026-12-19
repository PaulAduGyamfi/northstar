import { createHash } from "node:crypto";
import { type Db, readFeed } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId, canonicalJson } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evidenceExportPorts } from "./evidence-ports.js";

// The failure-evidence export's wiring (NS-550) on PGlite: read, shape, check, then record. The
// reader's and recorder's own rows are tested in packages/db; this shows the order: one export is
// one `evidence.exported` event in the feed, and a failure before the record writes none.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
const NOW = new Date("2026-12-19T12:00:00Z");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "needs_human")).candidateId);
});

afterEach(async () => {
  await close();
});

// The candidate's evidence.exported events, as the feed shows them.
const exported = async () =>
  (await readFeed(db, candidateId, { limit: 50 }))
    .filter((f) => f.type === "evidence.exported")
    .map((f) => [f.actor, f.aggregate]);

describe("evidenceExportPorts (NS-550)", () => {
  it("answers a bundle that hashes back to its own bundleSha256 and records one event for it", async () => {
    const ports = evidenceExportPorts(
      db,
      async () => candidateId,
      () => NOW,
    );
    const body = await ports.exportBundle(undefined);
    const { bundleSha256, ...rest } = body;
    expect([
      body.window.days,
      sha256(canonicalJson(rest)) === bundleSha256,
      await exported(),
    ]).toEqual([30, true, [["user", `candidate:${candidateId}`]]]);
  });

  it("records one event per export", async () => {
    const ports = evidenceExportPorts(
      db,
      async () => candidateId,
      () => NOW,
    );
    await ports.exportBundle(undefined);
    await ports.exportBundle(90);
    expect((await exported()).length).toBe(2);
  });

  it("records no event when the read fails", async () => {
    const ports = evidenceExportPorts(
      db,
      async () => {
        throw new Error("no candidate");
      },
      () => NOW,
    );
    await expect(ports.exportBundle(undefined)).rejects.toThrow("no candidate");
    expect(await exported()).toEqual([]);
  });
});
