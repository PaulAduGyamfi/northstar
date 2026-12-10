import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EMBED_DIMENSIONS, EMBED_MODEL, type EmbedClient, MAX_EMBED_INPUTS } from "@northstar/llm";
import { embeddingText, emptyFields, findDuplicate } from "@northstar/sources";
import { z } from "zod";

// The duplicate threshold's measurement (NS-284, #469, slice 4 of NS-129): a labelled synthetic
// set of job pairs, embedded once by Paul (`--record`), then replayed for free to report how well
// each cosine threshold separates the same role from different ones, beside the plain-code
// shingle rule. A report for Paul to pick JOB_DUPLICATE_THRESHOLD from, never a gate.

const PairJob = z
  .object({
    title: z.string().min(1),
    company: z.string().min(1),
    location: z.string().min(1).nullable(),
    description: z.string().min(1).nullable(),
    requirements: z.array(z.string().min(1)),
  })
  .strict();
type PairJob = z.infer<typeof PairJob>;

export const Pair = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]+$/),
    label: z.enum(["duplicate", "different"]),
    // reworded: the same role on two sources; near_miss: alike but another role; unrelated.
    kind: z.enum(["reworded", "near_miss", "unrelated"]),
    a: PairJob,
    b: PairJob,
  })
  .strict()
  // A duplicate is always a rewording, and a rewording always a duplicate, so counts by kind and
  // by label agree.
  .refine((p) => (p.label === "duplicate") === (p.kind === "reworded"));
export type Pair = z.infer<typeof Pair>;

// Vectors keyed by the SHA-256 of the exact text embedded, stamped with the model and size, so a
// recording from another model is never compared with the client's.
const VectorsFile = z
  .object({
    model: z.string(),
    dimensions: z.number().int(),
    vectors: z.record(z.string().regex(/^[0-9a-f]{64}$/), z.array(z.number().finite())),
  })
  .strict();
type VectorsFile = z.infer<typeof VectorsFile>;

export const dupesPaths = (root: string) => {
  const dir = join(root, "job-embed");
  return {
    pairs: join(dir, "pairs.jsonl"),
    fixtures: join(dir, "fixtures"),
    vectors: join(dir, "fixtures", "vectors.json"),
  };
};

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// The text a job is embedded by: the product's own `embeddingText`, so the measure matches what
// a pass sends. Null when the job can't be compared (the set's test holds every job to non-null).
export const pairText = (job: PairJob) =>
  embeddingText({ title: job.title, company: job.company, requirements: job.requirements });

export function readPairs(
  text: string,
): { ok: true; pairs: Pair[] } | { ok: false; problem: string } {
  const pairs: Pair[] = [];
  const ids = new Set<string>();
  for (const [i, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, problem: `pairs line ${i + 1}: not JSON` };
    }
    const pair = Pair.safeParse(parsed);
    if (!pair.success) return { ok: false, problem: `pairs line ${i + 1}: not a pair` };
    if (ids.has(pair.data.id)) return { ok: false, problem: `pairs line ${i + 1}: id repeated` };
    if (pairText(pair.data.a) === null || pairText(pair.data.b) === null) {
      return { ok: false, problem: `pairs line ${i + 1}: a job has no text to embed` };
    }
    ids.add(pair.data.id);
    pairs.push(pair.data);
  }
  return { ok: true, pairs };
}

// Cosine similarity; 0 for a zero vector (the store never keeps one, but a file could).
export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

// What `findDuplicate`'s content rule says about a pair: job a as the saved job, b as a new
// posting from another link, so only the content rule (company, title, place, shingles) can match.
export function shingleSaysDuplicate(pair: Pair): boolean {
  const { a, b } = pair;
  const match = findDuplicate(
    [
      {
        jobId: "a",
        company: a.company,
        title: a.title,
        location: a.location,
        description: a.description,
        sources: [{ url: "https://example.com/jobs/a", ats: null, atsPostingId: null }],
      },
    ],
    {
      ...emptyFields(),
      title: b.title,
      company: b.company,
      location: b.location,
      description: b.description,
      requirements: b.requirements,
    },
    { url: "https://example.com/jobs/b", method: "text", ats: null, atsPostingId: null },
  );
  return match !== null;
}

export type Tally = {
  caught: number;
  missed: number;
  wronglyPaired: number;
  precision: number | null;
  recall: number | null;
};

// Precision and recall of a yes/no call per pair against its label. Precision is null when
// nothing was called a duplicate (undefined, not perfect).
export function tally(pairs: readonly Pair[], says: (pair: Pair) => boolean): Tally {
  let caught = 0;
  let missed = 0;
  let wronglyPaired = 0;
  for (const p of pairs) {
    const yes = says(p);
    if (p.label === "duplicate") {
      if (yes) caught += 1;
      else missed += 1;
    } else if (yes) wronglyPaired += 1;
  }
  const called = caught + wronglyPaired;
  const duplicates = caught + missed;
  return {
    caught,
    missed,
    wronglyPaired,
    precision: called === 0 ? null : caught / called,
    recall: duplicates === 0 ? null : caught / duplicates,
  };
}

// The thresholds Paul chooses among: 0.50 to 0.99, as JOB_DUPLICATE_THRESHOLD allows.
export const THRESHOLDS = Array.from({ length: 50 }, (_, i) => (50 + i) / 100);

export function thresholdTable(
  pairs: readonly Pair[],
  similarityOf: ReadonlyMap<string, number>,
): { threshold: number; tally: Tally }[] {
  return THRESHOLDS.map((threshold) => ({
    threshold,
    // A pair is called a duplicate at or above the threshold, as `findSimilarJobs` stores one.
    tally: tally(pairs, (p) => (similarityOf.get(p.id) ?? 0) >= threshold),
  }));
}

const pct = (x: number | null) => (x === null ? "  —  " : `${(x * 100).toFixed(1)}%`.padStart(6));

function tallyLine(name: string, t: Tally): string {
  return `${name}: caught ${t.caught}, missed ${t.missed}, wrongly paired ${t.wronglyPaired}, precision ${pct(t.precision).trim()}, recall ${pct(t.recall).trim()}`;
}

// Each pair's similarity from the recorded vectors, or the first pair whose text is missing.
function similarities(
  pairs: readonly Pair[],
  file: VectorsFile,
): { ok: true; sims: Map<string, number> } | { ok: false; pairId: string } {
  const sims = new Map<string, number>();
  for (const p of pairs) {
    const va = file.vectors[sha256(pairText(p.a) ?? "")];
    const vb = file.vectors[sha256(pairText(p.b) ?? "")];
    // A missing vector, or one of another size (a hand-edited file), is no vector at all.
    if (va?.length !== file.dimensions || vb?.length !== file.dimensions) {
      return { ok: false, pairId: p.id };
    }
    sims.set(p.id, cosine(va, vb));
  }
  return { ok: true, sims };
}

// Every unique text of the set, in a stable order (first seen).
function uniqueTexts(pairs: readonly Pair[]): string[] {
  const seen = new Set<string>();
  for (const p of pairs) {
    for (const job of [p.a, p.b]) seen.add(pairText(job) ?? "");
  }
  return [...seen];
}

function printTable(
  print: (line: string) => void,
  title: string,
  pairs: readonly Pair[],
  sims: ReadonlyMap<string, number>,
): void {
  print(title);
  print("threshold  caught  missed  wrongly paired  precision  recall");
  for (const row of thresholdTable(pairs, sims)) {
    const t = row.tally;
    print(
      `     ${row.threshold.toFixed(2)}  ${String(t.caught).padStart(6)}  ${String(t.missed).padStart(6)}  ${String(t.wronglyPaired).padStart(14)}  ${pct(t.precision).padStart(9)}  ${pct(t.recall)}`,
    );
  }
}

// `eval dupes [--record]`. Replay is the default and what CI runs; it reads only the committed
// files. `--record` embeds each unique text once and writes the vectors file once, at the end.
export async function runDupes(deps: {
  root: string;
  record: boolean;
  print: (line: string) => void;
  // Builds the real client; only --record calls it (it costs money).
  embedClient: (() => EmbedClient) | null;
}): Promise<number> {
  const paths = dupesPaths(deps.root);
  if (!existsSync(paths.pairs)) {
    deps.print("no pairs: evals/job-embed/pairs.jsonl");
    return 1;
  }
  const read = readPairs(readFileSync(paths.pairs, "utf8"));
  if (!read.ok) {
    deps.print(read.problem);
    return 1;
  }
  const pairs = read.pairs;
  const count = (f: (p: Pair) => boolean) => pairs.filter(f).length;
  deps.print(
    `job-embed: ${pairs.length} pairs (${count((p) => p.label === "duplicate")} duplicate, ${count((p) => p.kind === "near_miss")} near miss, ${count((p) => p.kind === "unrelated")} unrelated)`,
  );

  if (deps.record) {
    if (deps.embedClient === null) {
      deps.print("--record needs OPENAI_API_KEY");
      return 1;
    }
    const client = deps.embedClient();
    const texts = uniqueTexts(pairs);
    const vectors: Record<string, number[]> = {};
    try {
      for (let i = 0; i < texts.length; i += MAX_EMBED_INPUTS) {
        const batch = texts.slice(i, i + MAX_EMBED_INPUTS);
        const out = await client.embed(batch);
        // The client answers one vector per text or throws; anything else is a bug, never a gap.
        if (out.length !== batch.length) throw new RangeError("short batch");
        batch.forEach((text, j) => {
          vectors[sha256(text)] = out[j] as number[];
        });
      }
    } catch (e) {
      // The class only: an error never carries the texts or the key out of the client.
      deps.print(`recording stopped: ${e instanceof Error ? e.name : "Error"}; nothing written`);
      return 1;
    }
    mkdirSync(paths.fixtures, { recursive: true });
    const file: VectorsFile = { model: EMBED_MODEL, dimensions: EMBED_DIMENSIONS, vectors };
    writeFileSync(paths.vectors, `${JSON.stringify(file)}\n`);
    deps.print(`recorded ${texts.length} texts: evals/job-embed/fixtures/vectors.json`);
  }

  deps.print(tallyLine("shingle rule (findDuplicate)", tally(pairs, shingleSaysDuplicate)));
  if (!existsSync(paths.vectors)) {
    deps.print("embeddings: not recorded yet (Paul runs eval dupes --record once)");
    return 0;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(paths.vectors, "utf8"));
  } catch {
    deps.print("vectors.json is not JSON");
    return 1;
  }
  const file = VectorsFile.safeParse(parsed);
  if (!file.success) {
    deps.print("vectors.json is not a vectors file");
    return 1;
  }
  if (file.data.model !== EMBED_MODEL || file.data.dimensions !== EMBED_DIMENSIONS) {
    deps.print(
      `vectors.json was recorded with another model or size: record again for ${EMBED_MODEL} at ${EMBED_DIMENSIONS}`,
    );
    return 1;
  }
  const sims = similarities(pairs, file.data);
  if (!sims.ok) {
    deps.print(`vectors.json has no vector for pair ${sims.pairId}: record again`);
    return 1;
  }
  printTable(deps.print, "Every pair", pairs, sims.sims);
  // In the product the shingle rule merges its matches at ingest, so the threshold only ever
  // decides the pairs it kept apart: this is the table to choose from.
  const keptApart = pairs.filter((p) => !shingleSaysDuplicate(p));
  printTable(
    deps.print,
    `Pairs the shingle rule kept apart (the ones the threshold decides): ${keptApart.length}`,
    keptApart,
    sims.sims,
  );
  deps.print(
    "Note: pairs named *-other-co share every requirement line but the company, so they test the hardest wrong pairings.",
  );
  return 0;
}
