import { describe, expect, it } from "vitest";
import {
  APPLIED_AT_COMPANY,
  addedRow,
  addedStateWords,
  CANT_PREPARE,
  duplicateLine,
  fillProblem,
  fillResultWords,
  fitNote,
  fitWords,
  freshMatch,
  type JobView,
  jobAnchor,
  jobRow,
  jobSearch,
  jobsForRole,
  matchesView,
  NEEDS_GOOGLE,
  NO_JOBS,
  OPEN_UNVERIFIED,
  OPEN_UNVERIFIED_LINE,
  openUnverifiedLine,
  postedWords,
  pressSubmitLine,
  queueResultWords,
  reasonWords,
  roleHeading,
  safeLink,
  scoreBlock,
  scoreHelp,
  TOO_OLD,
  WATCH_COMPANIES_LINK,
  whyLines,
} from "./jobs";

// The jobs page's words (NS-130 slice 10). Invented companies only.
describe("postedWords", () => {
  it("says how long ago a job was posted in hours, then days", () => {
    expect([0, 3, 23, 24, 50].map(postedWords)).toEqual([
      "Posted in the last hour",
      "Posted 3 hours ago",
      "Posted 23 hours ago",
      "Posted yesterday",
      "Posted 2 days ago",
    ]);
  });
});

describe("fitWords", () => {
  it("keeps caveats visible beside a numeric grade and skips routine matches", () => {
    const fit = { score: 100, band: "queue", reason: "ok", stretch: false } as const;
    const evidence = {
      title: "exact",
      pay: "unknown",
      place: "unknown",
      mustHave: { matched: 1, total: 1 },
      levelMismatch: false,
      missing: [],
      dealbreaker: false,
    };
    expect(fitNote(fit, evidence)).toBe("2 checks unknown");
    expect(fitNote(fit, { ...evidence, place: "ok" })).toBe("1 check unknown");
    expect(fitNote({ ...fit, stretch: true, reason: "below_comp_floor" })).toBe(
      "a stretch · pay is below your floor",
    );
    expect(fitNote(fit)).toBeNull();
    expect(fitNote(null, evidence)).toBeNull();
  });

  it("says the score and band in words, a stretch, or that a score is coming", () => {
    expect([
      fitWords({ score: 88, band: "queue", reason: "ok", stretch: false }),
      fitWords({ score: 64, band: "suggest", reason: "ok", stretch: true }),
      fitWords({ score: 30, band: "skip", reason: "below_threshold:mustHave", stretch: false }),
      fitWords(null),
    ]).toEqual([
      "Fit 88 out of 100 · strong match",
      "Fit 64 out of 100 · worth a look · a stretch",
      "Fit 30 out of 100 · weak match (weakest on must-have skills)",
      "Checking how well it fits you",
    ]);
  });

  // NS-432: a check the scorer couldn't make counts as passed, so a 100 with unknowns says so.
  it("says how many checks were unknown instead of a bare perfect score", () => {
    const why = {
      title: "match",
      levelMismatch: false,
      pay: "unknown",
      place: "unknown",
      mustHave: { matched: 3, total: 3 },
      missing: [],
      dealbreaker: false,
    };
    expect([
      fitWords({ score: 100, band: "queue", reason: "ok", stretch: false }, null, why),
      fitWords({ score: 100, band: "queue", reason: "ok", stretch: false }, null, {
        ...why,
        pay: "meets",
        place: "match",
      }),
      fitWords({ score: 100, band: "queue", reason: "ok", stretch: false }, null, null),
    ]).toEqual([
      "Fit 100 on what Northstar could check, 2 unknown · strong match",
      "Fit 100 out of 100 · strong match",
      "Fit 100 out of 100 · strong match",
    ]);
  });

  it("says what to add when nothing can be scored yet (NS-312)", () => {
    expect([fitWords(null, "resume"), fitWords(null, "preferences")]).toEqual([
      "No match score: add your resume",
      "No match score: say what jobs you want",
    ]);
  });
});

describe("scoreBlock (NS-312)", () => {
  it("names the resume first, then the preferences, and nothing when setup can't be read", () => {
    expect([
      scoreBlock({ resume: false, preferences: false }),
      scoreBlock({ resume: true, preferences: false }),
      scoreBlock({ resume: true, preferences: true }),
      scoreBlock(null),
    ]).toEqual(["resume", "preferences", null, null]);
  });
});

describe("scoreHelp (NS-312)", () => {
  it("links to what to add only when something blocks scoring and some job has no score", () => {
    const scored = { fit: { score: 70, band: "suggest", reason: "ok", stretch: false } };
    const unscored = { fit: null };
    expect([
      scoreHelp([unscored] as JobView[], "resume"),
      scoreHelp([unscored] as JobView[], "preferences")?.href,
      scoreHelp([unscored] as JobView[], null),
      scoreHelp([scored] as JobView[], "resume"),
    ]).toEqual([
      { href: "/settings/resume", text: "Add your resume to see how well each job fits you." },
      "/settings/jobs",
      null,
      null,
    ]);
  });
});

describe("reasonWords", () => {
  it("says why a job got its band, and leaves out a code it doesn't know", () => {
    expect(
      [
        "ok",
        "dealbreaker",
        "below_comp_floor",
        "no_evidence",
        "below_threshold:title",
        "below_threshold:other",
        "weird",
        null,
      ].map(reasonWords),
    ).toEqual([
      null,
      "matches one of your dealbreakers",
      "pay is below your floor",
      "nothing on your resume to match yet",
      "weakest on the title",
      null,
      null,
      null,
    ]);
  });
});

describe("jobRow", () => {
  it("joins company, place and remote kind, and keeps an https link", () => {
    expect(
      jobRow({
        rank: 2,
        title: "Backend Engineer",
        company: "Initech",
        location: "New York, NY",
        remote: "hybrid",
        ageHours: 5,
        fit: { score: 80, band: "queue", reason: "ok", stretch: false },
        url: "https://boards.greenhouse.io/initech/jobs/1",
      }),
    ).toEqual({
      key: "2",
      title: "Backend Engineer",
      where: "Initech · New York, NY · Hybrid",
      posted: "Posted 5 hours ago",
      fit: "Fit 80 out of 100 · strong match",
      why: [],
      link: "https://boards.greenhouse.io/initech/jobs/1",
      page: null,
      queueId: null,
      application: null,
      sameCompany: null,
      duplicate: null,
      notQueued: null,
      pressSubmit: null,
      openUnverified: null,
    });
  });

  it("names a job with no title, company or place plainly", () => {
    const row = jobRow({
      rank: 1,
      title: null,
      company: null,
      location: null,
      remote: null,
      ageHours: 0,
      fit: null,
      url: null,
    });
    expect([row.title, row.where, row.link]).toEqual([
      "Untitled job",
      "Company and place unknown",
      null,
    ]);
  });
});

describe("Prepare an application (NS-293)", () => {
  const base = {
    rank: 1,
    title: "Backend Engineer",
    company: "Initech",
    location: null,
    remote: null,
    ageHours: 1,
    fit: null,
    url: null,
  } as const;

  it("offers the button on a job with no application", () => {
    const row = jobRow({ ...base, id: "job-1", application: null });
    expect([row.queueId, row.application]).toEqual(["job-1", null]);
  });

  it("shows where an open application is instead of the button", () => {
    const row = jobRow({ ...base, id: "job-1", application: { id: "app-1", open: true } });
    expect([row.queueId, row.application]).toEqual([
      null,
      { words: "You're applying to this job.", link: "/pipeline/app-1" },
    ]);
  });

  it("says a finished application was sent before, with no button", () => {
    const row = jobRow({ ...base, id: "job-1", application: { id: "app-1", open: false } });
    expect([row.queueId, row.application?.words]).toEqual([
      null,
      "You applied to this job before.",
    ]);
  });

  it("offers no button when the API didn't say whether the job has an application", () => {
    expect(jobRow({ ...base }).queueId).toBe(null);
  });

  it("words every answer plainly, and anything unknown as a try-again", () => {
    expect(
      [
        "added",
        "already_added",
        "already_applied",
        "posting_closed",
        "draft",
        "not_found",
        "x",
      ].map(queueResultWords),
    ).toEqual([
      "Added to your list. Nothing is sent until you approve it.",
      "Already added. Northstar is preparing this application.",
      "You already applied to this job.",
      "This job's posting has closed, so there's nothing to apply to.",
      "This job is missing its title or company. Add them first, then try again.",
      "This job isn't saved any more.",
      "Couldn't add this job right now. Try again in a minute.",
    ]);
  });
});

describe("whyLines (NS-130 slice 11, UX-014)", () => {
  const why = {
    title: "partial",
    levelMismatch: true,
    pay: "below",
    place: "ok",
    mustHave: { matched: 4, total: 6 },
    missing: ["Kubernetes", "Terraform"],
    dealbreaker: true,
  };

  it("words each check, the must-haves and what the experience doesn't show", () => {
    expect(whyLines(why)).toEqual([
      "Title: close to your target titles, at a level you didn't list",
      "Pay: below your floor",
      "Place: fits your locations",
      "Must-haves: 4 of 6 backed by your experience",
      "Not shown in your experience: Kubernetes, Terraform",
      "Matches one of your dealbreakers",
    ]);
  });

  it("leaves out an unknown code and a job with no must-haves listed", () => {
    expect(
      whyLines({
        ...why,
        title: "sideways",
        levelMismatch: false,
        pay: "unknown",
        place: "elsewhere",
        mustHave: { matched: 0, total: 0 },
        missing: [],
        dealbreaker: false,
      }),
    ).toEqual(["Pay: can't compare with your floor"]);
  });

  it("never says a pay it couldn't compare (another currency, no floor) wasn't stated", () => {
    const lines = whyLines({ ...why, title: "unknown", pay: "unknown", place: "unknown" });
    expect([lines.slice(0, 3), lines.some((l) => l.includes("not stated"))]).toEqual([
      [
        "Title: can't check against your target titles, at a level you didn't list",
        "Pay: can't compare with your floor",
        "Place: can't check against your places",
      ],
      false,
    ]);
  });

  it("gives no lines when the API sent no why, or none at all", () => {
    expect([whyLines(null), whyLines(undefined)]).toEqual([[], []]);
  });
});

describe("safeLink", () => {
  it("renders only https links, whatever the API sent", () => {
    expect([
      safeLink("https://jobs.example.com/1"),
      safeLink("javascript:alert(1)"),
      safeLink("http://jobs.example.com/1"),
      safeLink(null),
    ]).toEqual(["https://jobs.example.com/1", null, null, null]);
  });
});

describe("jobsForRole", () => {
  it("links a direction to its jobs with the role encoded", () => {
    expect(jobsForRole("c++ engineer & lead")).toBe("/jobs?role=c%2B%2B%20engineer%20%26%20lead");
  });
});

describe("roleHeading", () => {
  it("names the role a filtered list shows", () => {
    expect(roleHeading("backend engineer")).toBe("Jobs for backend engineer");
  });
});

describe("the jobs page for a first-time user (NS-301)", () => {
  it("says what will show up and points to watching companies, never a command", () => {
    expect([NO_JOBS, WATCH_COMPANIES_LINK, /jobs (watch|add)|</.test(NO_JOBS)]).toEqual([
      "No strong matches yet. Northstar shows jobs here when they fit your resume and search. Choose companies to watch for more.",
      "/settings/companies",
      false,
    ]);
  });
});

describe("jobs Paul added (NS-338)", () => {
  const mine = {
    id: "4f1c2b3a-0000-4000-8000-000000000001",
    state: "ready" as const,
    application: null,
    title: "Platform Engineer",
    company: "Globex",
    fit: { score: 88, band: "queue" as const },
    url: "https://boards.greenhouse.io/globex/jobs/1",
  };

  it("words where each one stands: its score, none yet, a draft or a closed posting", () => {
    expect([
      addedStateWords(mine),
      addedStateWords({ ...mine, fit: null }),
      addedStateWords({ ...mine, state: "draft", title: null, fit: null }),
      addedStateWords({ ...mine, state: "closed" }),
    ]).toEqual([
      "Fit 88 out of 100 · strong match",
      "Not scored yet",
      "Missing job title. Open the posting and fill in these details.",
      "The job posting has closed",
    ]);
  });

  it("gives each row the anchor the add form links to, and offers to prepare only a ready job", () => {
    const ready = addedRow(mine);
    const draft = addedRow({ ...mine, state: "draft", title: null });
    expect([ready.anchor, ready.queueId, draft.queueId, draft.title]).toEqual([
      "job-4f1c2b3a-0000-4000-8000-000000000001",
      mine.id,
      null,
      "Job without a title",
    ]);
  });

  it("keeps only an id's safe characters in its anchor", () => {
    expect(jobAnchor('x"><img src=y>')).toBe("job-ximgsrcy");
  });

  it("drops a link that isn't https", () => {
    expect(addedRow({ ...mine, url: "javascript:alert(1)" }).link).toBe(null);
  });
});

describe("filling a draft in (NS-338 slice 3)", () => {
  const draft = {
    id: "4f1c2b3a-0000-4000-8000-000000000002",
    state: "draft" as const,
    application: null,
    title: null,
    company: "Globex",
    fit: null,
    url: null,
  };

  it("offers the form on a draft only, starting from what it already has", () => {
    expect([
      addedRow(draft).fill,
      addedRow({ ...draft, state: "ready", title: "Platform Engineer" }).fill,
    ]).toEqual([{ jobId: draft.id, title: "", company: "Globex" }, null]);
  });

  it("asks for both values, each under the limit, before sending anything", () => {
    expect([
      fillProblem(" ", "Globex"),
      fillProblem("Platform Engineer", "x".repeat(201)),
      fillProblem("Platform Engineer", "Globex"),
    ]).toEqual([
      "Add both the job title and the company.",
      "Use 200 characters or fewer for each.",
      null,
    ]);
  });

  it("words each answer, and never promises a score it didn't get", () => {
    expect([
      fillResultWords(200, "ready"),
      fillResultWords(200, "draft"),
      fillResultWords(400, "bad_request"),
      fillResultWords(404, "not_found"),
      fillResultWords(409, "not_draft"),
      fillResultWords(503, "unavailable"),
      fillResultWords(null, null),
    ]).toEqual([
      "Saved. Northstar is scoring this job now.",
      "Saved, but Northstar still needs its title and company.",
      "Northstar couldn't use that. Check the title and company.",
      "This job isn't saved any more.",
      "This job already has its title and company.",
      "Northstar couldn't save that just now. Nothing is lost. Try again.",
      "Northstar couldn't save that just now. Nothing is lost. Try again.",
    ]);
  });
});

describe("a job at a company Paul already applied to (NS-354)", () => {
  const ranked: JobView = {
    rank: 1,
    id: "4f1c2b3a-0000-4000-8000-000000000003",
    application: null,
    appliedAtCompany: true,
    title: "Platform Engineer",
    company: "Globex",
    location: null,
    remote: null,
    ageHours: 2,
    fit: { score: 88, band: "queue", reason: "ok", stretch: false },
    url: null,
  };

  it("says so and still offers to prepare it", () => {
    const row = jobRow(ranked);
    expect([row.sameCompany, row.queueId]).toEqual([APPLIED_AT_COMPANY, ranked.id]);
  });

  it("says nothing for a job with its own application, or from an older answer", () => {
    expect([
      jobRow({ ...ranked, application: { id: "a1", open: true } }).sameCompany,
      jobRow({ ...ranked, appliedAtCompany: undefined }).sameCompany,
    ]).toEqual([null, null]);
  });

  it("marks a ready job Paul added, never a draft", () => {
    const mine = {
      id: "4f1c2b3a-0000-4000-8000-000000000003",
      state: "ready" as const,
      application: null,
      appliedAtCompany: true,
      title: "Platform Engineer",
      company: "Globex",
      fit: null,
      url: null,
    };
    expect([
      addedRow(mine).sameCompany,
      addedRow({ ...mine, state: "draft", title: null }).sameCompany,
    ]).toEqual([APPLIED_AT_COMPANY, null]);
  });
});

describe("the same role as a job Paul already applied to (NS-409)", () => {
  const twin = {
    title: "Platform Engineer",
    company: "Globex",
    applicationId: "4f1c2b3a-0000-4000-8000-0000000000aa",
  };
  const ranked: JobView = {
    rank: 1,
    id: "4f1c2b3a-0000-4000-8000-000000000004",
    application: null,
    appliedAtCompany: true,
    duplicateOf: twin,
    title: "Platform Engineer",
    company: "Globex Inc",
    location: null,
    remote: null,
    ageHours: 2,
    fit: { score: 88, band: "queue", reason: "ok", stretch: false },
    url: null,
  };

  it("distinguishes queued, unsent and sent matches and lets people link or dismiss suggestions", () => {
    const duplicate = {
      ...twin,
      status: "queued",
      source: "Greenhouse",
      confirmed: false,
      suggestionId: "pair",
    };
    expect(freshMatch({ ...ranked, duplicateOf: duplicate })).toBe(true);
    expect(freshMatch({ ...ranked, duplicateOf: { ...duplicate, confirmed: true } })).toBe(false);
    const row = jobRow({ ...ranked, duplicateOf: duplicate });
    expect(row.duplicate).toMatchObject({
      words: expect.stringContaining("Already queued via Greenhouse"),
      suggestionId: "pair",
    });
    expect(row.queueId).toBe(ranked.id);
    const linked = jobRow({
      ...ranked,
      duplicateOf: { ...duplicate, confirmed: true, status: "submitted" },
    });
    expect(linked.queueId).toBeNull();
    expect(linked.duplicate?.words).toContain("Already applied via Greenhouse");
    expect(linked.duplicate?.suggestionId).toBeUndefined();
    expect(
      duplicateLine({ duplicateOf: { ...duplicate, status: "needs_human" } })?.words,
    ).toContain("Needs you");
  });

  it("shows the existing stage and source when both postings already resolve to one job", () => {
    const row = jobRow({
      ...ranked,
      application: { id: "a1", open: true, status: "submitted", source: "Ashby" },
    });
    expect(row.application?.words).toBe("Already applied via Ashby.");
    expect(row.queueId).toBeNull();
    expect(row.duplicate).toBeNull();
  });
  it("names the job applied to, links to its application and still offers to prepare this one", () => {
    const row = jobRow(ranked);
    expect([row.duplicate, row.sameCompany, row.queueId]).toEqual([
      {
        words:
          "Looks like the same role as Platform Engineer at Globex, which you already applied to.",
        link: "/pipeline/4f1c2b3a-0000-4000-8000-0000000000aa",
      },
      // The duplicate line says more, so the company line steps aside.
      null,
      ranked.id,
    ]);
  });

  it("reads plainly when the other job has no title or company", () => {
    expect(
      duplicateLine({ application: null, duplicateOf: { ...twin, title: null, company: null } })
        ?.words,
    ).toBe("Looks like the same role as a job, which you already applied to.");
  });

  it("says nothing for a job with its own application, or from an older answer", () => {
    expect([
      jobRow({ ...ranked, application: { id: "a1", open: true } }).duplicate,
      jobRow({ ...ranked, duplicateOf: undefined }).duplicate,
    ]).toEqual([null, null]);
  });

  it("marks a ready job Paul added, never a draft", () => {
    const mine = {
      id: "4f1c2b3a-0000-4000-8000-000000000004",
      state: "ready" as const,
      application: null,
      duplicateOf: twin,
      title: "Platform Engineer",
      company: "Globex Inc",
      fit: null,
      url: null,
    };
    expect([
      addedRow(mine).duplicate?.link,
      addedRow({ ...mine, state: "draft", title: null }).duplicate,
    ]).toEqual(["/pipeline/4f1c2b3a-0000-4000-8000-0000000000aa", null]);
  });
});

describe("a strong match the queue leaves out (NS-374 finding 6)", () => {
  const ranked: JobView = {
    rank: 1,
    id: "4f1c2b3a-0000-4000-8000-000000000004",
    application: null,
    appliedAtCompany: false,
    notQueued: "cant_prepare",
    title: "Platform Engineer",
    company: "Globex",
    location: null,
    remote: null,
    ageHours: 2,
    fit: { score: 88, band: "queue", reason: "ok", stretch: false },
    url: null,
  };

  it("says why for each code and still offers to prepare it", () => {
    expect([
      jobRow(ranked).notQueued,
      jobRow({ ...ranked, notQueued: "too_old" }).notQueued,
      jobRow({ ...ranked, notQueued: "needs_google" }).notQueued,
      jobRow(ranked).queueId,
    ]).toEqual([CANT_PREPARE, TOO_OLD, NEEDS_GOOGLE, ranked.id]);
  });

  it("says nothing with no code, from an older answer, or once it has an application", () => {
    expect([
      jobRow({ ...ranked, notQueued: null }).notQueued,
      jobRow({ ...ranked, notQueued: undefined }).notQueued,
      jobRow({ ...ranked, application: { id: "a1", open: true } }).notQueued,
    ]).toEqual([null, null, null]);
  });

  it("says why for a ready job Paul added, never a draft", () => {
    const mine = {
      id: "4f1c2b3a-0000-4000-8000-000000000004",
      state: "ready" as const,
      application: null,
      notQueued: "too_old" as const,
      title: "Platform Engineer",
      company: "Globex",
      fit: null,
      url: null,
    };
    expect([
      addedRow(mine).notQueued,
      addedRow({ ...mine, state: "draft", title: null }).notQueued,
    ]).toEqual([TOO_OLD, null]);
  });
});

describe("job browsing", () => {
  it("preserves active filters across pages and starts on page one after a filter change", () => {
    const search = jobSearch({ role: "Health & safety", direct: "true", page: "3", fresh: "true" });
    expect(search.path).toBe("/jobs?view=fresh&page=3&role=Health+%26+safety&direct=true");
    expect(search.href({ page: 4 })).toBe(
      "/jobs?role=Health+%26+safety&direct=true&fresh=true&page=4",
    );
    expect(search.href({ direct: false })).toBe("/jobs?role=Health+%26+safety&fresh=true");
    expect(search.href({ view: "older" })).toBe(
      "/jobs?role=Health+%26+safety&direct=true&view=older",
    );
    expect(jobSearch({ page: "not-a-number", direct: ["true"] }).path).toBe(
      "/jobs?view=recent&page=1",
    );
  });

  it("includes LinkedIn links by application and age and only suggests scored matches", () => {
    const alert: JobView = {
      rank: 1,
      alert: { postingId: "123", seen: "2026-01-01T00:00:00.000Z" },
      ageHours: 720,
      title: "Designer",
      company: "Example",
      location: null,
      remote: null,
      fit: null,
      url: "https://example.com/jobs/123",
    };
    expect(matchesView(alert, "fresh")).toBe(true);
    expect(matchesView({ ...alert, application: { id: "one", open: true } }, "fresh")).toBe(false);
    expect(matchesView(alert, "suggested")).toBe(false);
    expect(
      matchesView(
        { ...alert, fit: { score: 62, reason: "ok", band: "suggest", stretch: false } },
        "suggested",
      ),
    ).toBe(true);
    expect(matchesView({ ...alert, ageHours: 721 }, "older")).toBe(true);
    expect(matchesView({ ...alert, ageHours: 721 }, "fresh")).toBe(false);
  });

  it("doesn't call an undated job newly posted or mark an 80-day-old job as fresh", () => {
    const old: JobView = {
      rank: 1,
      ageHours: 80 * 24,
      title: "Pharmacist",
      company: null,
      location: null,
      remote: null,
      firstSeenOnly: true,
      url: null,
      fit: { score: 96, reason: "ok", band: "queue", stretch: false },
    };
    expect(jobRow(old).posted).toBe("First seen 80 days ago");
    expect(freshMatch(old)).toBe(false);
    expect(matchesView(old, "older")).toBe(true);
    expect(matchesView(old, "recent")).toBe(false);
    expect(
      matchesView(
        {
          ...old,
          ageHours: 12,
          fit: { score: 63, reason: "no_resume_match", band: "suggest", stretch: false },
        },
        "suggested",
      ),
    ).toBe(false);
  });
});

describe("a posting Northstar can't check is still open (NS-592)", () => {
  it("says so only when the API says so, and the row carries it", () => {
    expect([
      openUnverifiedLine({ openUnverified: true }),
      openUnverifiedLine({}),
      jobRow(
        {
          rank: 1,
          title: "Backend Engineer",
          company: "Initech",
          location: null,
          remote: null,
          ageHours: 5,
          fit: null,
          url: "https://www.example.com/careers/1",
          openUnverified: true,
        },
        null,
      ).openUnverified,
    ]).toEqual([OPEN_UNVERIFIED_LINE, null, OPEN_UNVERIFIED_LINE]);
  });

  it("says it in short words that name no job site", () => {
    expect([OPEN_UNVERIFIED, OPEN_UNVERIFIED_LINE]).toEqual([
      "Can't confirm it's still open",
      "Northstar can't check whether this posting is still open. Look at it before you apply.",
    ]);
  });
});

describe("a job Paul submits himself (NS-477)", () => {
  it("says the extension fills it and he presses Submit, only when the API says so", () => {
    expect([pressSubmitLine({ pressSubmit: true }), pressSubmitLine({})]).toEqual([
      "You'll press Submit; the extension fills it.",
      null,
    ]);
  });
});
