import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBED_DIMENSIONS, EMBED_MODEL, type EmbedClient } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import {
  cosine,
  dupesPaths,
  type Pair,
  pairText,
  readPairs,
  shingleSaysDuplicate,
  tally,
  thresholdTable,
} from "./dupes.js";

const evalsRoot = fileURLToPath(new URL("..", import.meta.url));
const committed = () => {
  const read = readPairs(readFileSync(dupesPaths(evalsRoot).pairs, "utf8"));
  if (!read.ok) throw new Error(read.problem);
  return read.pairs;
};

const job = (title: string, company: string, requirements: string[], description: string) => ({
  title,
  company,
  location: "Austin, TX",
  description,
  requirements,
});
const DESC =
  "Bluefin Payments moves money for small businesses and you will build the services behind payouts.";
const pair = (id: string, label: Pair["label"], a: Pair["a"], b: Pair["b"]): Pair => ({
  id,
  label,
  kind: label === "duplicate" ? "reworded" : "near_miss",
  a,
  b,
});

describe("the committed pair set", () => {
  it("has at least 40 synthetic pairs with both labels and all three kinds, each job embeddable", () => {
    const pairs = committed();
    expect(pairs.length).toBeGreaterThanOrEqual(40);
    expect(new Set(pairs.map((p) => p.label))).toEqual(new Set(["duplicate", "different"]));
    expect(new Set(pairs.map((p) => p.kind))).toEqual(
      new Set(["reworded", "near_miss", "unrelated"]),
    );
    for (const p of pairs) {
      expect([pairText(p.a) !== null, pairText(p.b) !== null]).toEqual([true, true]);
    }
    // The shingle rule's answer on the set, pinned: a changed pair or dedupe rule shows here.
    const caught = pairs.filter((p) => p.label === "duplicate" && shingleSaysDuplicate(p)).length;
    const wrong = pairs.filter((p) => p.label === "different" && shingleSaysDuplicate(p)).length;
    expect([caught, wrong]).toEqual([6, 0]);
    // Synthetic only: the repo is public.
    expect(readFileSync(dupesPaths(evalsRoot).pairs, "utf8")).not.toMatch(/@(?!example\.com)/);
  });
});

describe("readPairs", () => {
  it("names a bad line by its number", () => {
    expect(readPairs("{nope")).toEqual({ ok: false, problem: "pairs line 1: not JSON" });
    const one = JSON.stringify(
      pair("x", "duplicate", job("A", "B", [], DESC), job("A", "B", [], DESC)),
    );
    expect(readPairs(`${one}\n${one}`)).toEqual({
      ok: false,
      problem: "pairs line 2: id repeated",
    });
    expect(readPairs(JSON.stringify({ id: "x" }))).toEqual({
      ok: false,
      problem: "pairs line 1: not a pair",
    });
    // A duplicate must be a rewording.
    const mislabelled = {
      ...pair("y", "duplicate", job("A", "B", [], DESC), job("A", "B", [], DESC)),
      kind: "unrelated",
    };
    expect(readPairs(JSON.stringify(mislabelled))).toEqual({
      ok: false,
      problem: "pairs line 1: not a pair",
    });
  });
});

describe("cosine", () => {
  it("is 1 for the same direction, 0 for orthogonal or zero vectors, -1 for opposite", () => {
    expect(cosine([1, 2], [2, 4])).toBeCloseTo(1, 12);
    expect(cosine([1, 0], [0, 3])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(cosine([1, 1], [-1, -1])).toBeCloseTo(-1, 12);
  });
});

describe("tally and thresholdTable", () => {
  const pairs = [
    pair("d1", "duplicate", job("A", "B", [], DESC), job("A", "B", [], DESC)),
    pair("d2", "duplicate", job("A", "B", [], DESC), job("A", "B", [], DESC)),
    pair("n1", "different", job("A", "B", [], DESC), job("C", "B", [], DESC)),
  ];
  const sims = new Map([
    ["d1", 0.95],
    ["d2", 0.7],
    ["n1", 0.8],
  ]);

  it("counts caught, missed and wrongly paired at each threshold, at or above it", () => {
    const at = (t: number) => thresholdTable(pairs, sims).find((r) => r.threshold === t)?.tally;
    expect(at(0.7)).toEqual({
      caught: 2,
      missed: 0,
      wronglyPaired: 1,
      precision: 2 / 3,
      recall: 1,
    });
    expect(at(0.8)).toEqual({
      caught: 1,
      missed: 1,
      wronglyPaired: 1,
      precision: 0.5,
      recall: 0.5,
    });
    expect(at(0.96)).toEqual({
      caught: 0,
      missed: 2,
      wronglyPaired: 0,
      precision: null,
      recall: 0,
    });
  });

  it("covers every threshold JOB_DUPLICATE_THRESHOLD allows, 0.50 to 0.99", () => {
    const ts = thresholdTable(pairs, sims).map((r) => r.threshold);
    expect([ts.length, ts[0], ts.at(-1)]).toEqual([50, 0.5, 0.99]);
  });

  it("gives no precision when nothing was called a duplicate", () => {
    expect(tally(pairs, () => false).precision).toBeNull();
  });
});

describe("shingleSaysDuplicate", () => {
  const reqs = ["Go", "Kafka"];
  it("is findDuplicate's content rule: the same company, title and description match", () => {
    expect(
      shingleSaysDuplicate(
        pair("s1", "duplicate", job("Backend Engineer", "Bluefin", reqs, DESC), {
          ...job("Backend Engineer", "Bluefin, Inc.", [...reqs].reverse(), DESC),
          location: "Austin, TX, United States",
        }),
      ),
    ).toBe(true);
  });

  it("misses a reworded copy, whose description differs, and never pairs another title", () => {
    expect(
      shingleSaysDuplicate(
        pair(
          "s2",
          "duplicate",
          job("Backend Engineer", "Bluefin", reqs, DESC),
          job(
            "Backend Engineer",
            "Bluefin",
            reqs,
            "Posted via a recruiting partner. Payouts for shops.",
          ),
        ),
      ),
    ).toBe(false);
    expect(
      shingleSaysDuplicate(
        pair(
          "s3",
          "different",
          job("Backend Engineer", "Bluefin", reqs, DESC),
          job("Staff Engineer", "Bluefin", reqs, DESC),
        ),
      ),
    ).toBe(false);
  });
});

describe("eval dupes", () => {
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const pairs = [
    pair(
      "same",
      "duplicate",
      job("Backend Engineer", "Bluefin", ["Go", "Kafka"], DESC),
      job("Backend Engineer", "Bluefin", ["Kafka", "Go"], DESC),
    ),
    pair(
      "other",
      "different",
      job("Backend Engineer", "Bluefin", ["Go", "Kafka"], DESC),
      job("Data Analyst", "Quartzlake", ["SQL"], "Quartzlake runs a freight marketplace."),
    ),
  ];

  function folder() {
    const root = mkdtempSync(join(tmpdir(), "dupes-"));
    mkdirSync(join(root, "job-embed"), { recursive: true });
    writeFileSync(dupesPaths(root).pairs, `${pairs.map((p) => JSON.stringify(p)).join("\n")}\n`);
    return root;
  }

  // A fake client: one fixed vector per company, so the same company's texts are alike.
  function fakeClient(calls: { texts: string[] }): EmbedClient {
    return {
      async embed(texts) {
        calls.texts.push(...texts);
        return texts.map((t) => {
          const v = new Array<number>(EMBED_DIMENSIONS).fill(0);
          v[t.includes("Bluefin") ? 0 : 1] = 1;
          return v;
        });
      },
    };
  }

  const run = async (root: string, argv: string[], client: EmbedClient | null = null) => {
    const printed: string[] = [];
    const code = await main({
      argv,
      env: {},
      registry: {},
      root,
      print: (l) => printed.push(l),
      now: () => 0,
      today: () => "2026-12-10",
      liveClient: () => {
        throw new Error("no Anthropic call here");
      },
      embedClient: () => client,
    });
    return { code, printed };
  };

  it("says embeddings aren't recorded yet and passes, with the shingle rule's line", async () => {
    const r = await run(folder(), ["dupes"]);
    expect(r.code).toBe(0);
    expect(r.printed).toEqual([
      "job-embed: 2 pairs (1 duplicate, 1 near miss, 0 unrelated)",
      "shingle rule (findDuplicate): caught 1, missed 0, wrongly paired 0, precision 100.0%, recall 100.0%",
      "embeddings: not recorded yet (Paul runs eval dupes --record once)",
    ]);
  });

  it("records each unique text once, then replays offline with a row per threshold", async () => {
    const root = folder();
    const calls = { texts: [] as string[] };
    const recorded = await run(root, ["dupes", "--record"], fakeClient(calls));
    // Three unique texts: the first job appears in both pairs.
    expect([recorded.code, calls.texts.length, new Set(calls.texts).size]).toEqual([0, 3, 3]);
    const file = JSON.parse(readFileSync(dupesPaths(root).vectors, "utf8"));
    expect([file.model, file.dimensions, Object.keys(file.vectors).sort()]).toEqual([
      EMBED_MODEL,
      EMBED_DIMENSIONS,
      calls.texts.map(sha).sort(),
    ]);

    // Replay never calls the client, even when one is there.
    const replayed = await run(root, ["dupes"], fakeClient(calls));
    expect([replayed.code, calls.texts.length]).toEqual([0, 3]);
    expect(replayed.printed).toContain(
      "threshold  caught  missed  wrongly paired  precision  recall",
    );
    expect(replayed.printed).toContain(
      "     0.99       1       0               0     100.0%  100.0%",
    );
    // Two tables: every pair, then the pairs the shingle rule kept apart. It caught the one
    // duplicate, so the second table holds only the different pair.
    expect(replayed.printed.filter((l) => /^ {5}0\.\d\d/.test(l))).toHaveLength(100);
    expect(replayed.printed).toContain(
      "Pairs the shingle rule kept apart (the ones the threshold decides): 1",
    );
  });

  it("refuses vectors from another model, and names a pair with no vector", async () => {
    const root = folder();
    mkdirSync(dupesPaths(root).fixtures, { recursive: true });
    writeFileSync(
      dupesPaths(root).vectors,
      JSON.stringify({ model: "other-model", dimensions: EMBED_DIMENSIONS, vectors: {} }),
    );
    const wrong = await run(root, ["dupes"]);
    expect([wrong.code, wrong.printed.at(-1)]).toEqual([
      1,
      `vectors.json was recorded with another model or size: record again for ${EMBED_MODEL} at ${EMBED_DIMENSIONS}`,
    ]);
    writeFileSync(
      dupesPaths(root).vectors,
      JSON.stringify({ model: EMBED_MODEL, dimensions: EMBED_DIMENSIONS, vectors: {} }),
    );
    const missing = await run(root, ["dupes"]);
    expect([missing.code, missing.printed.at(-1)]).toEqual([
      1,
      "vectors.json has no vector for pair same: record again",
    ]);
    // A vector of another length is no vector either (a hand-edited file).
    const texts = pairs.flatMap((p) => [p.a, p.b]).map((j) => pairText(j) ?? "");
    writeFileSync(
      dupesPaths(root).vectors,
      JSON.stringify({
        model: EMBED_MODEL,
        dimensions: EMBED_DIMENSIONS,
        vectors: Object.fromEntries(texts.map((t) => [sha(t), [1, 0]])),
      }),
    );
    expect((await run(root, ["dupes"])).printed.at(-1)).toBe(
      "vectors.json has no vector for pair same: record again",
    );
  });

  it("records nothing without a key or when a call fails, and refuses unknown flags", async () => {
    const root = folder();
    const noKey = await run(root, ["dupes", "--record"], null);
    expect([noKey.code, noKey.printed.at(-1)]).toEqual([1, "--record needs OPENAI_API_KEY"]);
    const failing: EmbedClient = {
      embed: async () => {
        throw new TypeError("network down");
      },
    };
    const failed = await run(root, ["dupes", "--record"], failing);
    expect([failed.code, failed.printed.at(-1)]).toEqual([
      1,
      "recording stopped: TypeError; nothing written",
    ]);
    const short: EmbedClient = { embed: async () => [] };
    const shorted = await run(root, ["dupes", "--record"], short);
    expect([shorted.code, shorted.printed.at(-1)]).toEqual([
      1,
      "recording stopped: RangeError; nothing written",
    ]);
    expect((await run(root, ["dupes"])).printed.at(-1)).toBe(
      "embeddings: not recorded yet (Paul runs eval dupes --record once)",
    );
    const usage = await run(root, ["dupes", "--live"]);
    expect([usage.code, usage.printed]).toEqual([1, ["usage: eval dupes [--record]"]]);
  });

  it("is part of eval --all, which passes while it isn't recorded", async () => {
    const r = await run(folder(), ["--all"]);
    expect([r.code, r.printed.at(-1)]).toEqual([0, "all 1 eval(s) at or above baseline"]);
  });
});
