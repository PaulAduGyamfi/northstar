import { describe, expect, it } from "vitest";
import { boardsIn, MAX_BOARDS_PER_POSTING, MAX_LINKS } from "./discover.js";

// Automatic company discovery (NS-317 slice 1): the boards a posting names. Invented companies
// only.

const keys = (texts: (string | null)[]) => boardsIn(texts).map((b) => `${b.ats}:${b.board}`);

describe("boardsIn (NS-317)", () => {
  it("finds a whole board named in a description, in each ATS's spelling", () => {
    expect(
      keys([
        [
          "Our sister teams hire at https://boards.greenhouse.io/globex and",
          "https://jobs.lever.co/Initech, https://jobs.ashbyhq.com/hooli.",
          "See https://careers.smartrecruiters.com/Acme or https://apply.workable.com/umbrella/!",
          "Also https://acme.wd5.myworkdayjobs.com/en-US/External",
        ].join(" "),
      ]),
    ).toEqual([
      "greenhouse:globex",
      "lever:initech",
      "ashby:hooli",
      "smartrecruiters:Acme",
      "workable:umbrella",
      "workday:acme.wd5/External",
    ]);
  });

  it("turns a posting link into its company's board", () => {
    expect(
      keys([
        "https://news.ycombinator.com/item?id=1",
        "https://boards.greenhouse.io/globex/jobs/4012345",
        "Apply: https://jobs.ashbyhq.com/hooli/3f1c2b7e-0000-4000-8000-000000000001 (remote)",
        "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-US/Backend-Engineer_JR-1042",
        "https://jobs.smartrecruiters.com/Acme/744000012345678-site-reliability-engineer",
        "https://apply.workable.com/umbrella/j/A1B2C3D4E5",
      ]),
    ).toEqual([
      "greenhouse:globex",
      "ashby:hooli",
      "workday:acme.wd5/External",
      "smartrecruiters:Acme",
      "workable:umbrella",
    ]);
  });

  it("leaves out Lever's EU host, the HN thread, other sites and plain http", () => {
    expect(
      keys([
        "https://jobs.eu.lever.co/initech/3f1c2b7e-0000-4000-8000-000000000001",
        "https://news.ycombinator.com/submitted?id=whoishiring",
        "https://www.linkedin.com/jobs/view/123 https://example.com/careers",
        "http://boards.greenhouse.io/globex",
      ]),
    ).toEqual([]);
  });

  it("names each board once, however often and however it is linked", () => {
    expect(
      keys([
        "https://boards.greenhouse.io/globex/jobs/1",
        "https://boards.greenhouse.io/globex https://job-boards.greenhouse.io/globex/jobs/2",
      ]),
    ).toEqual(["greenhouse:globex"]);
  });

  it("ignores text that only looks like a link, and quotes or brackets around one", () => {
    expect(
      keys([
        'boards.greenhouse.io/globex "https://jobs.lever.co/initech" <https://jobs.ashbyhq.com/hooli>',
        "(https://apply.workable.com/umbrella) https://jobs.lever.co/ https:// https://",
      ]),
    ).toEqual(["lever:initech", "ashby:hooli", "workable:umbrella"]);
  });

  it("stops at its caps, however long the text", () => {
    const boards = Array.from({ length: 30 }, (_, i) => `https://jobs.lever.co/co${i}`).join(" ");
    expect(boardsIn([boards])).toHaveLength(MAX_BOARDS_PER_POSTING);
    const noise = Array.from({ length: MAX_LINKS + 5 }, (_, i) => `https://example.com/${i}`);
    expect(boardsIn([`${noise.join(" ")} https://jobs.lever.co/late`])).toEqual([]);
  });

  it("reads a long description quickly and never past its budget", () => {
    const long = `${"a".repeat(200_000)} https://jobs.lever.co/initech`;
    const started = performance.now();
    expect(boardsIn([long])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads a link made of a long run of punctuation quickly and finds nothing in it", () => {
    const dots = `https://a${".".repeat(99_000)}x ${",;".repeat(400)}`;
    const started = performance.now();
    expect(boardsIn([dots, `https://jobs.lever.co/initech${".".repeat(1_500)}`])).toEqual([
      expect.objectContaining({ ats: "lever", board: "initech" }),
    ]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
