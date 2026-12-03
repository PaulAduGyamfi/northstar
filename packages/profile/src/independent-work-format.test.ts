import { describe, expect, it } from "vitest";
import { trackAtLine } from "./growth-file.js";
import {
  formatIndependentWork,
  parseIndependentWork,
  unwritableWork,
  type WorkEntry,
} from "./independent-work.js";

// The work file written back from the app's list (NS-324 slice 2). Invented entries only.

const ENTRIES: WorkEntry[] = [
  {
    title: "Open-source scheduler",
    start: "2026-02",
    end: null,
    link: "https://example.com/scheduler",
    lines: ["Wrote the retry queue", "Cut p99 latency from 900 ms to 120 ms"],
  },
  {
    title: "Course: Distributed systems",
    start: "2025-10",
    end: "2026-01",
    link: null,
    lines: ["Passed with 92%"],
  },
];

describe("formatIndependentWork", () => {
  it("reads back through the command's parser as the same entries", () => {
    const parsed = parseIndependentWork(formatIndependentWork(ENTRIES).text);
    expect(parsed).toEqual({ ok: true, value: ENTRIES });
  });

  it("names each entry's header line, so a refusal maps to its entry", () => {
    const { text, firstLines } = formatIndependentWork(ENTRIES);
    expect(firstLines).toEqual([1, 5]);
    const bad = formatIndependentWork([
      ENTRIES[0] as WorkEntry,
      { ...(ENTRIES[1] as WorkEntry), start: "2026-13" },
    ]);
    const parsed = parseIndependentWork(bad.text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.error.map((p) => trackAtLine(bad.firstLines, p.line))).toEqual([1]);
    expect(text.split("\n")[4]).toBe("Course: Distributed systems | 2025-10 | 2026-01");
  });

  it("lets the parser refuse a title that would read as a line", () => {
    const parsed = parseIndependentWork(
      formatIndependentWork([{ ...(ENTRIES[1] as WorkEntry), title: "- sneaky" }]).text,
    );
    expect(parsed.ok).toBe(false);
  });
});

describe("unwritableWork", () => {
  const ok = ENTRIES[0] as WorkEntry;
  it("refuses a | in the title or link and a line break anywhere, and allows | in a line", () => {
    expect([
      unwritableWork(ok),
      unwritableWork({ ...ok, title: "A | B" }),
      unwritableWork({ ...ok, link: "https://example.com/a|b" }),
      unwritableWork({ ...ok, lines: ["one\ntwo"] }),
      unwritableWork({ ...ok, lines: ["tab\there"] }),
      unwritableWork({ ...ok, title: "A\u2028B" }),
      unwritableWork({ ...ok, lines: ["choose A | B"] }),
    ]).toEqual([false, true, true, true, true, true, false]);
  });
});
