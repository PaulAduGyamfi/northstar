import { describe, expect, it } from "vitest";
import {
  type BriefBody,
  briefIntro,
  briefProblem,
  briefSections,
  hasBrief,
  REFRESH_LABEL,
  RefreshedBody,
  refreshLink,
  refreshProblem,
  resumeLink,
  SITE_RESULTS,
  SUMMARY_NOTE,
  SummaryBody,
  siteWords,
  sourceWords,
  summaryProblem,
  summaryView,
} from "./interview-brief";

const posting = { kind: "posting" as const, label: "Backend Engineer" };

// A synthetic brief as the API answers it: every line already checked and cited.
const brief: BriefBody = {
  company: "Example Logistics",
  canSummarize: false,
  leftOut: 0,
  hasResume: true,
  lines: [
    { section: "role", text: "Backend Engineer", sources: [posting] },
    {
      section: "about",
      text: "Example Logistics moves freight for small shops.",
      sources: [posting],
    },
    { section: "roles", text: "Data Engineer", sources: [{ ...posting, label: "Data Engineer" }] },
    { section: "stack", text: "PostgreSQL", sources: [posting] },
    {
      section: "match",
      text: "Experience with PostgreSQL",
      sources: [
        { kind: "resume", label: "Ran the billing database on PostgreSQL" },
        { kind: "story", label: "Cutting the nightly job time" },
      ],
    },
    { section: "gap", text: "Experience with Kafka", sources: [posting] },
  ],
};

describe("briefSections", () => {
  it("puts the job, the company, what Paul can point to and what to get ready for first", () => {
    expect(briefSections(brief).map((s) => s.heading)).toEqual([
      "The job",
      "About the company",
      "What you can point to",
      "What to get ready for",
      "Other open jobs there",
      "Tools their postings name",
    ]);
  });

  it("shows other jobs and tools side by side, and every other part one line at a time", () => {
    expect(briefSections(brief).map((s) => [s.heading, s.chips])).toEqual([
      ["The job", false],
      ["About the company", false],
      ["What you can point to", false],
      ["What to get ready for", false],
      ["Other open jobs there", true],
      ["Tools their postings name", true],
    ]);
  });

  it("names the resume line and story behind each match", () => {
    const match = briefSections(brief).find((s) => s.heading === "What you can point to");
    expect(match?.items).toEqual([
      {
        text: "Experience with PostgreSQL",
        sources: [
          "Your resume: Ran the billing database on PostgreSQL",
          "Your story: Cutting the nightly job time",
        ],
      },
    ]);
  });

  it("names the posting behind each line about the company", () => {
    const about = briefSections(brief).find((s) => s.heading === "About the company");
    expect(about?.items[0]?.sources).toEqual(["From the job posting: Backend Engineer"]);
  });

  it("shows no sources on gaps, other jobs and tools, which all come from postings", () => {
    const sections = briefSections(brief).filter((s) =>
      ["What to get ready for", "Other open jobs there", "Tools their postings name"].includes(
        s.heading,
      ),
    );
    expect(sections.flatMap((s) => s.items.flatMap((i) => i.sources))).toEqual([]);
  });

  it("shows the same source words only once on a line", () => {
    const twice = {
      ...brief,
      lines: [
        {
          section: "about" as const,
          text: "Example Logistics ships.",
          sources: [posting, posting],
        },
      ],
    };
    expect(briefSections(twice)[0]?.items[0]?.sources).toEqual([
      "From the job posting: Backend Engineer",
    ]);
  });

  it("leaves out a part with no lines", () => {
    const onlyRole = { ...brief, lines: brief.lines.filter((l) => l.section === "role") };
    expect(briefSections(onlyRole).map((s) => s.heading)).toEqual(["The job"]);
  });
});

describe("sourceWords", () => {
  it("names the company's own website without its address", () => {
    expect(sourceWords({ kind: "site", label: "https://example.com/" })).toBe(
      "From the company's own website",
    );
  });

  it("says a resume line or story without an empty name when its label is missing", () => {
    expect(sourceWords({ kind: "resume", label: "" })).toBe("A line on your resume");
    expect(sourceWords({ kind: "story", label: "" })).toBe("One of your stories");
  });

  it("says only the job posting when the title is unknown", () => {
    expect(sourceWords({ kind: "posting", label: "" })).toBe("From the job posting");
  });
});

describe("briefIntro", () => {
  it("says the brief comes only from stored postings, the resume and stories", () => {
    expect(briefIntro(brief)).toEqual([
      "Built from job postings at Example Logistics and your own resume and stories. Nothing was looked up online.",
    ]);
  });

  it("says when nothing on the resume matches yet", () => {
    const noMatch = { ...brief, lines: brief.lines.filter((l) => l.section !== "match") };
    expect(briefIntro(noMatch)[1]).toBe(
      "Nothing on your resume matches this job's must-haves yet.",
    );
  });

  it("points to adding a resume when none is imported, never says nothing matches (#794)", () => {
    const noResume = {
      ...brief,
      hasResume: false,
      lines: brief.lines.filter((l) => l.section !== "match"),
    };
    expect([briefIntro(noResume)[1], resumeLink(noResume), resumeLink(brief)]).toEqual([
      "Add your resume, and Northstar matches it to this job's must-haves.",
      { href: "/settings/resume", text: "Add your resume" },
      null,
    ]);
  });

  it("counts must-haves left out, in words for one and many", () => {
    expect(briefIntro({ ...brief, leftOut: 1 })[1]).toBe(
      "One must-have was left out because its text couldn't be shown safely.",
    );
    expect(briefIntro({ ...brief, leftOut: 3 })[1]).toBe(
      "3 must-haves were left out because their text couldn't be shown safely.",
    );
  });
});

describe("briefProblem", () => {
  it("words each refusal without the server's code", () => {
    expect(briefProblem(409, "not_confirmed")).toBe(
      "Confirm this interview first, then ask for its brief.",
    );
    expect(briefProblem(404, "no_job")).toBe(
      "The job for this interview isn't saved as ready, so there's no brief.",
    );
    expect(briefProblem(404, "not_found")).toBe(
      "This interview isn't there anymore. Reload the page.",
    );
    expect(briefProblem(503, "brief_unchecked")).toBe(
      "Northstar couldn't check every line of this brief, so it isn't shown.",
    );
    expect(briefProblem(401, undefined)).toBe(
      "You've been signed out. Sign in again, then try again.",
    );
    expect(briefProblem(503, "unavailable")).toBe(
      "The brief couldn't be read right now. Try again in a minute.",
    );
  });
});

describe("hasBrief", () => {
  it("offers a brief only on an interview Paul confirmed", () => {
    expect(hasBrief("confirmed")).toBe(true);
    expect(hasBrief("dismissed")).toBe(false);
    expect(hasBrief(null)).toBe(false);
  });
});

describe("the website refresh", () => {
  it("names the company's own website only when a line quotes it", () => {
    const quoted: BriefBody = {
      ...brief,
      lines: [
        ...brief.lines,
        {
          section: "about",
          text: "Example Logistics ships same day.",
          sources: [{ kind: "site", label: "https://example.com/" }],
        },
      ],
    };
    expect(briefIntro(quoted, "read")[0]).toBe(
      "Built from job postings at Example Logistics, its own website and your own resume and stories.",
    );
  });

  it("says when the website was read but had nothing to quote, never claiming it", () => {
    expect(briefIntro(brief, "read").slice(0, 2)).toEqual([
      "Built from job postings at Example Logistics and your own resume and stories.",
      "Northstar read the company's website, but it said nothing to quote here.",
    ]);
  });

  it("says why the website wasn't read, without saying nothing was looked up", () => {
    expect(briefIntro(brief, "robots_disallow").slice(0, 2)).toEqual([
      "Built from job postings at Example Logistics and your own resume and stories.",
      "The company's website asks tools like Northstar not to read it, so it wasn't read.",
    ]);
  });

  it("says a failed check left the brief on screen unchanged", () => {
    const unchanged = "Northstar couldn't check what the website says, so the brief is unchanged.";
    expect([
      refreshProblem(503, "snapshot_refused"),
      refreshProblem(503, "brief_unchecked"),
    ]).toEqual([unchanged, unchanged]);
    expect(refreshProblem(409, "busy")).toBe(briefProblem(409, "busy"));
  });

  it("words every reason the website wasn't read, never a code", () => {
    for (const result of SITE_RESULTS) {
      if (result === "read") continue;
      const words = siteWords(result);
      expect(words).not.toContain("_");
      expect(words.endsWith(".")).toBe(true);
    }
  });

  it("words the refresh's own refusals", () => {
    expect([
      briefProblem(409, "no_domain"),
      briefProblem(409, "busy"),
      briefProblem(503, "snapshot_refused"),
    ]).toEqual([
      "Northstar only reads a website you saved for this company, and none is saved yet.",
      "Northstar is already reading a website. Try again in a minute.",
      "Northstar couldn't check every line of this brief, so it isn't shown.",
    ]);
  });

  it("reads the API's answer and refuses an unknown site result", () => {
    expect(RefreshedBody.safeParse({ site: "read", saved: true, brief }).success).toBe(true);
    expect(RefreshedBody.safeParse({ site: "hacked", saved: true, brief }).success).toBe(false);
    expect(REFRESH_LABEL).toBe("Read the company's website");
  });
});

describe("refreshLink", () => {
  it("links to the company web addresses page only when none is saved", () => {
    expect([refreshLink("no_domain"), refreshLink("busy"), refreshLink(undefined)]).toEqual([
      { href: "/settings/domains", text: "Add the company's web address" },
      null,
      null,
    ]);
  });
});

describe("the brief's summary (NS-283 slice 6)", () => {
  const summary = (over: Partial<SummaryBody> = {}): SummaryBody => ({
    outcome: "summarized",
    sentences: [
      {
        text: "Example Logistics moves freight for small shops.",
        from: ["Example Logistics moves freight for small shops."],
      },
      {
        text: "The role asks for PostgreSQL, which you have used.",
        from: ["PostgreSQL", "Experience with PostgreSQL", "PostgreSQL"],
      },
    ],
    dropped: 0,
    ...over,
  });

  it("shows each sentence with the brief lines it cites, word for word, once each", () => {
    expect(summaryView(summary())).toEqual({
      note: SUMMARY_NOTE,
      sentences: [
        {
          text: "Example Logistics moves freight for small shops.",
          from: ["Example Logistics moves freight for small shops."],
        },
        {
          text: "The role asks for PostgreSQL, which you have used.",
          from: ["PostgreSQL", "Experience with PostgreSQL"],
        },
      ],
    });
  });

  it("never shows a sentence with no cited line, and counts it as left out", () => {
    const view = summaryView(
      summary({ sentences: [...summary().sentences, { text: "Made up.", from: [] }], dropped: 1 }),
    );
    expect([view.sentences.map((s) => s.text), view.note]).toEqual([
      [
        "Example Logistics moves freight for small shops.",
        "The role asks for PostgreSQL, which you have used.",
      ],
      `${SUMMARY_NOTE} 2 sentences were left out because the brief doesn't back them.`,
    ]);
  });

  it("says why there is no summary, never showing a sentence", () => {
    const words = (over: Partial<SummaryBody>) => summaryView(summary(over));
    expect([
      words({ outcome: "no_lines", sentences: [] }),
      words({ outcome: "unchecked_lines", sentences: [] }),
      words({ outcome: "refused", sentences: [] }),
      words({ sentences: [], dropped: 4 }),
    ]).toEqual([
      { note: "This brief has nothing to sum up yet.", sentences: [] },
      {
        note: "Northstar couldn't check every line of this brief, so it didn't ask for a summary.",
        sentences: [],
      },
      {
        note: "Northstar couldn't get a summary it can check against the brief. Try again later.",
        sentences: [],
      },
      {
        note: "Northstar couldn't get a summary it can check against the brief. Try again later.",
        sentences: [],
      },
    ]);
  });

  it("refuses an answer of another shape", () => {
    expect(SummaryBody.safeParse({ outcome: "off", sentences: [], dropped: 0 }).success).toBe(
      false,
    );
  });

  it("says why a press gave nothing, never the server's code", () => {
    expect([
      summaryProblem(503, "paused"),
      summaryProblem(409, "busy"),
      summaryProblem(503, "unavailable"),
      summaryProblem(409, "not_confirmed"),
    ]).toEqual([
      "Summaries are paused right now. The Status page says why.",
      "Northstar is already writing a summary. Try again in a minute.",
      "The summary couldn't be made right now. Try again in a minute.",
      "Confirm this interview first, then ask for its brief.",
    ]);
  });
});
