import type { OfficialPosition } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { formatOfficialRecord, parseOfficialRecord, unwritablePosition } from "./facts.js";

// The official record written back from the app's list (NS-324 slice 2b). Invented employers only.

const RECORD: OfficialPosition[] = [
  {
    employer: "Initech",
    title: "Senior Engineer",
    startDate: "2021-03-01",
    endDate: null,
    current: true,
  },
  {
    employer: "Globex, Inc.",
    title: "Engineer",
    startDate: "2018-06",
    endDate: "2021-02",
    current: false,
  },
];

describe("formatOfficialRecord", () => {
  it("reads back through the command's parser as the same record", () => {
    expect(parseOfficialRecord(formatOfficialRecord(RECORD))).toEqual({ ok: true, value: RECORD });
  });

  it("puts position n on line n, so a refusal names its position", () => {
    const bad = formatOfficialRecord([
      RECORD[0] as OfficialPosition,
      { ...(RECORD[1] as OfficialPosition), endDate: "2017-01" },
    ]);
    const parsed = parseOfficialRecord(bad);
    expect(parsed.ok ? [] : parsed.error.map((e) => e.line)).toEqual([2]);
  });
});

describe("unwritablePosition", () => {
  const ok = RECORD[0] as OfficialPosition;
  it("refuses a |, a line break, and an employer the parser would skip as a comment", () => {
    expect([
      unwritablePosition(ok),
      unwritablePosition({ ...ok, employer: "A | B" }),
      unwritablePosition({ ...ok, title: "Engineer\nGlobex | Boss | 2020-01 | present" }),
      unwritablePosition({ ...ok, employer: " #1 Company" }),
      unwritablePosition({ ...ok, employer: "Company #1" }),
      unwritablePosition({ ...ok, employer: "Initech\rGlobex" }),
      unwritablePosition({ ...ok, title: "Engineer\u2028Boss" }),
      unwritablePosition({ ...ok, title: "Engineer\tBoss" }),
    ]).toEqual([false, true, true, true, false, true, true, true]);
  });
});
