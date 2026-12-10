import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecruiterExtractResult } from "@northstar/inbox";
import type { CallRecord, MessagesClient } from "@northstar/llm";
import { gradeRecruiterMessage, PREFERENCE_DEFAULTS } from "@northstar/sources";
import { describe, expect, it } from "vitest";
import {
  type Graded,
  gradeLabels,
  letterAgreement,
  readLabels,
  readPreferences,
} from "./agreement.js";
import { main } from "./cli.js";

const graded = (pairs: [string | null, string][]): Graded[] =>
  pairs.map(([grader, paul], i) =>
    grader === null
      ? { id: `e${i}`, paul: paul as Graded["paul"], grader: null, why: "refused" }
      : { id: `e${i}`, paul: paul as Graded["paul"], grader: grader as "A" },
  );

// `n` labels of which `agree` are within one letter (A vs B) and the rest two apart (A vs C).
const many = (n: number, agree: number) =>
  graded(Array.from({ length: n }, (_, i) => ["A", i < agree ? "B" : "C"]));

describe("letterAgreement", () => {
  it("counts exact and within-one matches, with D and F as neighbours", () => {
    const a = letterAgreement(
      graded([
        ["A", "A"],
        ["B", "C"],
        ["D", "F"],
        ["A", "C"],
      ]),
    );
    expect([a.total, a.exact, a.withinOne, a.rate]).toEqual([4, 1, 3, 0.75]);
  });

  it("meets the target only at 50 labels or more and 85% or more within one letter", () => {
    expect(letterAgreement(many(50, 43)).verdict).toBe("met");
    expect(letterAgreement(many(50, 42)).verdict).toBe("below_target");
    expect(letterAgreement(many(49, 49)).verdict).toBe("too_few_labels");
  });

  it("counts an email the grader couldn't grade against it", () => {
    const pairs: [string | null, string][] = Array.from({ length: 50 }, (_, i) =>
      i < 43 ? ["B", "B"] : [null, "B"],
    );
    pairs[0] = [null, "B"];
    const a = letterAgreement(graded(pairs));
    expect([a.withinOne, a.verdict]).toEqual([42, "below_target"]);
  });

  it("says too few labels when there are none", () => {
    expect(letterAgreement([])).toEqual({
      total: 0,
      exact: 0,
      withinOne: 0,
      rate: 0,
      verdict: "too_few_labels",
    });
  });
});

describe("readPreferences", () => {
  it("applies each field through the jobs prefs check, from the defaults", () => {
    const r = readPreferences({
      titles: "Backend Engineer, Platform Engineer",
      compFloor: "150000",
    });
    expect(r).toEqual({
      ok: true,
      prefs: {
        ...PREFERENCE_DEFAULTS,
        titles: ["Backend Engineer", "Platform Engineer"],
        compFloor: 150000,
      },
    });
  });

  it("refuses an unknown field or a bad value by the field's name", () => {
    expect(readPreferences({ salary: "lots" })).toEqual({
      ok: false,
      problem: "unknown preference: salary",
    });
    const bad = readPreferences({ remote: "on the moon" });
    expect(bad.ok === false && bad.problem.startsWith("preference remote:")).toBe(true);
    expect(readPreferences({ titles: 3 })).toEqual({
      ok: false,
      problem: "preference titles: give text",
    });
    expect(readPreferences(["titles"]).ok).toBe(false);
  });
});

describe("readLabels", () => {
  const line = (o: object) => JSON.stringify(o);

  it("reads one label a line and skips blank lines", () => {
    const r = readLabels(
      `${line({ id: "a", email: "Hi", label: "B" })}\n\n${line({ id: "b", email: "Yo", label: "F" })}\n`,
    );
    expect(r.ok && r.labels.map((l) => [l.id, l.label])).toEqual([
      ["a", "B"],
      ["b", "F"],
    ]);
  });

  it("stops on a bad line, naming its number and never its text", () => {
    const secret = "Hi Paul, reach me at someone@example.com";
    const cases = [
      [`{not json ${secret}`, "labels line 1: not JSON"],
      [
        line({ id: "a", email: secret, label: "E" }),
        "labels line 1: needs id, email and a letter A-F",
      ],
      // An id is printed, so it holds plain characters only, never text from an email.
      [
        line({ id: "Hi Paul\u0007", email: secret, label: "A" }),
        "labels line 1: needs id, email and a letter A-F",
      ],
      [
        `${line({ id: "a", email: secret, label: "A" })}\n${line({ id: "a", email: secret, label: "B" })}`,
        "labels line 2: id repeated",
      ],
    ] as const;
    for (const [text, problem] of cases) {
      const r = readLabels(text);
      expect(r).toEqual({ ok: false, problem });
      expect(JSON.stringify(r)).not.toContain("someone@example.com");
    }
  });
});

const record = { route: "recruiter-extract" } as CallRecord;
const FACTS = {
  roleTitle: "Backend Engineer",
  seniority: null,
  company: null,
  location: null,
  remote: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  agency: null,
  personalizedQuote: null,
  redFlags: [],
};

describe("gradeLabels", () => {
  it("grades with the grader's own letter and says why an email couldn't be graded", async () => {
    const answers: Record<string, () => Promise<RecruiterExtractResult>> = {
      ok: async () => ({ kind: "extracted", facts: FACTS, dropped: [], record }),
      refused: async () => ({ kind: "needs_human", reason: "refused", record }),
      broken: async () => {
        throw new TypeError("no fixture for this request");
      },
    };
    const out = await gradeLabels(
      [
        { id: "1", email: "ok", label: "B" },
        { id: "2", email: "refused", label: "C" },
        { id: "3", email: "broken", label: "D" },
      ],
      PREFERENCE_DEFAULTS,
      (email) => (answers[email] as () => Promise<RecruiterExtractResult>)(),
    );
    expect(out).toEqual([
      {
        id: "1",
        paul: "B",
        grader: gradeRecruiterMessage(FACTS, PREFERENCE_DEFAULTS, "ok").grade,
      },
      { id: "2", paul: "C", grader: null, why: "refused" },
      { id: "3", paul: "D", grader: null, why: "TypeError" },
    ]);
  });
});

// A Messages client that reads every email as stating only its role title, counting calls.
function factsClient(calls: { n: number }): MessagesClient {
  return {
    async create() {
      calls.n += 1;
      return {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [{ type: "text", text: JSON.stringify(FACTS), citations: null }],
        stop_reason: "end_turn",
        stop_sequence: null,
        stop_details: null,
        usage: {
          input_tokens: 100,
          output_tokens: 10,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          iterations: null,
        },
      } as unknown as Awaited<ReturnType<MessagesClient["create"]>>;
    },
  };
}

describe("eval agreement recruiter-grade", () => {
  const EMAIL = "Hi Paul, we're hiring a Backend Engineer. Reply to someone@example.com.";

  function folder(labels: number, paul: string) {
    const root = mkdtempSync(join(tmpdir(), "agreement-"));
    const dir = join(root, "recruiter-extract", "private");
    mkdirSync(dir, { recursive: true });
    const lines = Array.from({ length: labels }, (_, i) =>
      JSON.stringify({ id: `mail-${i + 1}`, email: EMAIL, label: paul }),
    );
    writeFileSync(join(dir, "labels.jsonl"), `${lines.join("\n")}\n`);
    writeFileSync(join(dir, "preferences.json"), JSON.stringify({ titles: "Backend Engineer" }));
    return root;
  }

  const run = async (root: string, argv: string[]) => {
    const printed: string[] = [];
    const calls = { n: 0 };
    const code = await main({
      argv,
      env: {},
      registry: {},
      root,
      print: (l) => printed.push(l),
      now: () => 0,
      today: () => "2026-12-10",
      liveClient: () => factsClient(calls),
    });
    return { code, printed, calls: calls.n };
  };

  const prefs = readPreferences({ titles: "Backend Engineer" });
  if (!prefs.ok) throw new Error(`the test's own preferences were refused: ${prefs.problem}`);
  const letter = gradeRecruiterMessage(FACTS, prefs.prefs, EMAIL).grade;

  it("records once, then replays for free, printing ids and letters only, and meets the target", async () => {
    const root = folder(50, letter);
    const recorded = await run(root, ["agreement", "recruiter-grade", "--record"]);
    expect([recorded.code, recorded.calls]).toEqual([0, 50]);

    const replayed = await run(root, ["agreement", "recruiter-grade"]);
    expect([replayed.code, replayed.calls]).toEqual([0, 0]);
    expect(replayed.printed[0]).toBe("recruiter grade agreement (replay)");
    expect(replayed.printed[1]).toBe(`  mail-1: graded ${letter}, you said ${letter}`);
    expect(replayed.printed.at(-1)).toBe(
      "50 labels, 50 exact, 50 within one letter (100%): target met",
    );
    // The email's own words never reach the output.
    expect(replayed.printed.join("\n")).not.toMatch(/someone@example\.com|hiring/);
  });

  it("fails with too few labels, and below the target when Paul disagrees", async () => {
    const few = await run(folder(3, letter), ["agreement", "recruiter-grade", "--live"]);
    expect([few.code, few.printed.at(-1)]).toEqual([
      1,
      "3 labels, 3 exact, 3 within one letter (100%): too few labels (the target needs 50)",
    ]);
    const far = letter === "A" || letter === "B" ? "F" : "A";
    const off = await run(folder(50, far), ["agreement", "recruiter-grade", "--live"]);
    expect(off.code).toBe(1);
    expect(off.printed.at(-1)).toMatch(/: below the 85% target$/);
  });

  it("marks every email couldn't grade when replaying with no fixtures", async () => {
    const r = await run(folder(2, letter), ["agreement", "recruiter-grade"]);
    expect(r.code).toBe(1);
    expect(r.printed[1]).toMatch(/^ {2}mail-1: couldn't grade \(\w+\), you said [A-F]$/);
  });

  it("names a missing file and refuses an unknown measure or flag", async () => {
    const empty = mkdtempSync(join(tmpdir(), "agreement-"));
    expect((await run(empty, ["agreement", "recruiter-grade"])).printed).toEqual([
      "recruiter grade agreement (replay)",
      "no labels: evals/recruiter-extract/private/labels.jsonl",
    ]);
    // With labels but no preferences, then preferences that aren't JSON.
    const root = folder(1, letter);
    const prefsPath = join(root, "recruiter-extract", "private", "preferences.json");
    rmSync(prefsPath);
    expect((await run(root, ["agreement", "recruiter-grade"])).printed.at(-1)).toBe(
      "no preferences: evals/recruiter-extract/private/preferences.json",
    );
    writeFileSync(prefsPath, "titles: Backend Engineer");
    const notJson = await run(root, ["agreement", "recruiter-grade"]);
    expect([notJson.code, notJson.printed.at(-1)]).toEqual([1, "preferences.json is not JSON"]);
    for (const argv of [
      ["agreement"],
      ["agreement", "mail"],
      ["agreement", "recruiter-grade", "--all"],
      ["agreement", "recruiter-grade", "--live", "--record"],
    ]) {
      const r = await run(empty, argv);
      expect([r.code, r.printed]).toEqual([
        1,
        ["usage: eval agreement recruiter-grade [--live | --record]"],
      ]);
    }
  });
});
