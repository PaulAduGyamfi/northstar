import { describe, expect, it } from "vitest";
import {
  APPLICATION_STATUSES,
  ApplicationsBody,
  type ApplicationView,
  boardColumns,
  cardTitle,
  changedAgo,
  detailAction,
  filterQuery,
  latestStopLine,
  nextStep,
  offersFill,
  PIPELINE_EMPTY,
  parseFilters,
  pipelineAction,
  pipelineView,
  prepareAgainWords,
  prepareNowResult,
  STATUS_WORDS,
  sourceWords,
  TimelineBody,
  tableRows,
  timelineItems,
} from "./pipeline";

describe("a preparation retry", () => {
  it.each([
    [200, { startedNow: true }, "started"],
    [200, { startedNow: false, reason: "not_running" }, "not_running"],
    [200, { startedNow: false, reason: "not_started" }, "not_started"],
    [200, { startedNow: false }, "unknown"],
    [200, { startedNow: "true" }, "unknown"],
    [200, null, "unknown"],
    [401, null, "signed_out"],
    [503, { startedNow: true }, "unknown"],
  ] as const)("only names a known result for %i %j", (status, body, expected) => {
    expect(prepareNowResult(status, body)).toBe(expected);
  });
});

// The pipeline page's plain logic (NS-168), without a browser. Synthetic jobs only.
const app = (over: Partial<ApplicationView>): ApplicationView => ({
  applicationId: "a1",
  status: "queued",
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  ats: "greenhouse",
  fitScore: null,
  fitBand: null,
  createdAt: "2026-11-25T12:00:00.000Z",
  updatedAt: "2026-11-25T12:00:00.000Z",
  ...over,
});

it("takes the newest application stop from the timeline", () => {
  const at = "2026-11-25T12:00:00.000Z";
  const item = (type: string, line: string) => ({ occurredAt: at, type, actor: "system", line });
  expect(
    latestStopLine([
      item("apply_submission.needs_human", "First stop"),
      item("application.moved", "Something else"),
      item("apply_submission.needs_human", "Latest stop"),
    ]),
  ).toBe("Latest stop");
  expect(latestStopLine([])).toBeNull();
});

describe("STATUS_WORDS", () => {
  it("has a word for every application status", () => {
    expect(APPLICATION_STATUSES.every((s) => STATUS_WORDS[s].length > 0)).toBe(true);
  });

  it("reads every ending that isn't an offer as a neutral 'Closed' (UX-020)", () => {
    expect([STATUS_WORDS.rejected, STATUS_WORDS.withdrawn, STATUS_WORDS.ghosted]).toEqual([
      "Closed",
      "Closed",
      "Closed",
    ]);
  });

  it("uses the shared status vocabulary (UX-020)", () => {
    expect([
      STATUS_WORDS.discovered,
      STATUS_WORDS.awaiting_approval,
      STATUS_WORDS.needs_human,
      STATUS_WORDS.in_process,
    ]).toEqual(["Found", "Waiting for your OK", "Finish it yourself", "Interviewing"]);
  });
});

describe("STATUS_WORDS case (NS-312)", () => {
  it("writes every status in sentence case, never lowercase like a code", () => {
    expect(APPLICATION_STATUSES.filter((s) => !/^[A-Z]/.test(STATUS_WORDS[s]))).toEqual([]);
  });
});

describe("nextStep", () => {
  it("says Paul applies on the site himself when the job is one he applies to by hand (#794)", () => {
    expect([nextStep("queued", false, true), nextStep("queued", false, false)]).toEqual([
      "You apply on this job site yourself. Your resume and saved answers are below.",
      "Northstar prepares the application next. If it needs something from you, it says so below.",
    ]);
  });

  it("says what happens next for every status, never a bare status word", () => {
    expect(
      ["discovered", "queued", "awaiting_approval", "submitting", "needs_human"].map((s) =>
        nextStep(s as (typeof APPLICATION_STATUSES)[number], false),
      ),
    ).toEqual([
      "Northstar found this job and hasn't started preparing the application yet.",
      "Northstar prepares the application next. If it needs something from you, it says so below.",
      "It waits for your OK in Review. Once it's approved, Northstar sends it.",
      "Northstar is sending the application now.",
      "Northstar needs you to finish this one yourself.",
    ]);
    expect(
      ["confirmed", "in_process", "offer", "ghosted"].map((s) =>
        nextStep(s as (typeof APPLICATION_STATUSES)[number], undefined),
      ),
    ).toEqual([
      "The employer confirmed receipt. Check your Inbox for updates.",
      "You're interviewing for this job.",
      "You have an offer for this job.",
      "This application is closed. There's nothing more to do.",
    ]);
  });

  it("points a turned-down application to Prepare it again, not to the Queue", () => {
    expect(nextStep("awaiting_approval", true)).toBe(
      "You turned this application down. Choose Prepare it again if you'd like a new one.",
    );
  });

  it("explains the hold reason instead of Review when already approved and waiting", () => {
    const blocker = { stage: "approved_waiting" as const, reasons: ["sending_paused"] };
    expect([
      nextStep("awaiting_approval", false, false, blocker),
      detailAction("awaiting_approval", false, blocker),
    ]).toEqual(["Sending applications is paused.", null]);
  });
});

describe("boardColumns", () => {
  it("makes one column per word that has applications, in the state machine's order", () => {
    const columns = boardColumns([
      app({ applicationId: "a", status: "rejected" }),
      app({ applicationId: "b", status: "queued" }),
      app({ applicationId: "c", status: "package_ready" }),
      app({ applicationId: "d", status: "ghosted" }),
    ]);
    expect(columns.map((c) => [c.word, c.items.map((i) => i.applicationId)])).toEqual([
      ["Getting ready", ["b", "c"]],
      ["Closed", ["a", "d"]],
    ]);
  });

  it("is empty when there are no applications", () => {
    expect(boardColumns([])).toEqual([]);
  });
});

describe("cardTitle", () => {
  it("names the job and company, or says what is missing on a draft", () => {
    expect([cardTitle(app({})), cardTitle(app({ jobTitle: null, company: null }))]).toEqual([
      "Backend Engineer at Example Corp",
      "Untitled job at Unknown company",
    ]);
  });
});

describe("ApplicationsBody", () => {
  it("refuses a status the state machine doesn't know", () => {
    expect(ApplicationsBody.safeParse({ items: [app({})] }).success).toBe(true);
    expect(ApplicationsBody.safeParse({ items: [{ ...app({}), status: "maybe" }] }).success).toBe(
      false,
    );
  });
});

describe("changedAgo", () => {
  it("never says 'just now ago'", () => {
    const now = Date.parse("2026-11-25T12:00:00.000Z");
    expect([
      changedAgo("2026-11-25T11:59:50.000Z", now),
      changedAgo("2026-11-25T09:00:00.000Z", now),
    ]).toEqual(["changed just now", "changed 3 hours ago"]);
  });
});

describe("parseFilters and filterQuery (NS-207)", () => {
  it("keeps only well-formed fields and the table view", () => {
    expect(
      parseFilters({
        company: " Globex ",
        band: "queue",
        source: "lever",
        from: "2026-11-01",
        to: "nope",
        view: "table",
        other: "x",
      }),
    ).toEqual({
      filters: { company: "Globex", band: "queue", source: "lever", from: "2026-11-01" },
      view: "table",
    });
  });

  it("drops an unknown band or source, an empty field and repeated values", () => {
    expect(
      parseFilters({ band: "great", source: "linkedin", company: "", to: ["2026-11-01", "x"] }),
    ).toEqual({ filters: {}, view: "board" });
  });

  it("writes the same URL for the same view, and reads it back", () => {
    const filters = { to: "2026-11-30", company: "Hooli Labs", band: "skip" as const };
    const query = filterQuery(filters, "table");
    const back = parseFilters(Object.fromEntries(new URLSearchParams(query.slice(1))));
    expect([query, back]).toEqual([
      "?company=Hooli+Labs&band=skip&to=2026-11-30&view=table",
      { filters, view: "table" },
    ]);
  });

  it("drops impossible dates and a reversed range, which the API would refuse", () => {
    expect([
      parseFilters({ from: "2026-13-01", to: "2026-02-30" }).filters,
      parseFilters({ from: "2026-11-02", to: "2026-11-01" }).filters,
      parseFilters({ from: "2026-11-01", to: "2026-11-01" }).filters,
    ]).toEqual([{}, {}, { from: "2026-11-01", to: "2026-11-01" }]);
  });

  it("writes nothing for no filters on the board", () => {
    expect(filterQuery({})).toBe("");
  });
});

describe("tableRows (NS-207)", () => {
  it("shows the status in words, the fit and its band, or not scored", () => {
    const now = Date.parse("2026-11-25T15:00:00.000Z");
    expect(
      tableRows(
        [
          app({ status: "rejected", fitScore: 88, fitBand: "queue" }),
          app({ applicationId: "a2", jobTitle: null, company: null }),
        ],
        now,
      ).map((r) => [r.title, r.company, r.status, r.fit, r.changed]),
    ).toEqual([
      ["Backend Engineer", "Example Corp", "Closed", "88 · Strong match", "changed 3 hours ago"],
      ["Untitled job", "Unknown company", "Getting ready", "No match score", "changed 3 hours ago"],
    ]);
  });

  it("shows Skipped (CAPTCHA) and the reason when withdrawn because of a CAPTCHA", () => {
    expect(nextStep("withdrawn", undefined, false, undefined, "captcha")).toBe(
      "Skipped because the job site asked for a CAPTCHA. Northstar never tries to pass these.",
    );
    const [row] = tableRows(
      [
        {
          applicationId: "c1",
          status: "withdrawn",
          jobTitle: "Platform Engineer",
          company: "Example Corp",
          ats: "ashby",
          fitScore: 90,
          fitBand: "queue",
          createdAt: "2026-11-25T09:00:00.000Z",
          updatedAt: "2026-11-25T09:00:00.000Z",
          skipReason: "captcha",
        },
      ],
      Date.parse("2026-11-25T12:00:00.000Z"),
    );
    expect([row?.status, row?.now]).toEqual([
      "Skipped (CAPTCHA)",
      "The job site asked for a CAPTCHA.",
    ]);
  });
});

describe("Prepare it again (NS-293)", () => {
  const app = {
    applicationId: "a1",
    status: "awaiting_approval",
    jobTitle: null,
    company: null,
    ats: null,
    fitScore: null,
    fitBand: null,
    createdAt: "2026-11-25T12:00:00.000Z",
    updatedAt: "2026-11-25T12:00:00.000Z",
  };

  it("reads whether the timeline offers it, and a timeline from before it as not offering it", () => {
    const offered = TimelineBody.parse({ application: app, items: [], canPrepareAgain: true });
    const older = TimelineBody.parse({ application: app, items: [] });
    expect([offered.canPrepareAgain, older.canPrepareAgain]).toEqual([true, undefined]);
  });

  it("words every answer plainly, and anything unknown as a try-again", () => {
    expect(["queued", "not_turned_down", "not_found", "x"].map(prepareAgainWords)).toEqual([
      "Done. Northstar will prepare a new version and send it to you for your OK. Nothing is sent until you approve it.",
      "This application isn't turned down any more, so there's nothing to redo.",
      "This application doesn't exist any more.",
      "Couldn't do that right now. Try again in a minute.",
    ]);
  });
});

describe("sourceWords (NS-292 slice 5)", () => {
  it("names a source by its site, and a job with none as somewhere else", () => {
    expect([
      sourceWords("greenhouse"),
      sourceWords("smartrecruiters"),
      sourceWords("other"),
    ]).toEqual(["Greenhouse", "SmartRecruiters", "somewhere else"]);
  });
});

describe("pipelineAction and detailAction (NS-301)", () => {
  it("sends Paul to the Queue's waiting items first, else to find jobs", () => {
    expect([pipelineAction(null), pipelineAction(0), pipelineAction(1), pipelineAction(2)]).toEqual(
      [
        { href: "/jobs", label: "Find jobs to apply to" },
        { href: "/jobs", label: "Find jobs to apply to" },
        { href: "/approvals", label: "Review 1 waiting for your OK" },
        { href: "/approvals", label: "Review 2 waiting for your OK" },
      ],
    );
  });
  it("gives an application's page an action only while it waits in the Queue", () => {
    expect([
      detailAction("awaiting_approval", false),
      detailAction("awaiting_approval", undefined),
      detailAction("awaiting_approval", true),
      detailAction("in_process", false),
    ]).toEqual([
      { href: "/approvals", label: "Open for review" },
      { href: "/approvals", label: "Open for review" },
      null,
      null,
    ]);
  });
  it("shows a first visit's empty state, or nothing matches under a filter, or the list", () => {
    expect([pipelineView(0, false), pipelineView(0, true), pipelineView(2, true)]).toEqual([
      "empty",
      "no_match",
      "list",
    ]);
    expect(PIPELINE_EMPTY).toBe(
      "Every application Northstar prepares for you shows up here, from the first draft to an offer. To start one, pick a job you like.",
    );
  });
});

describe("timelineItems (the 2026-12-10 click-through)", () => {
  it("shows each sending step once: the status move, not the gateway's line that repeats it", () => {
    const at = "2026-12-10T12:00:00.000Z";
    const item = (type: string, line: string) => ({ occurredAt: at, type, actor: "system", line });
    expect(
      timelineItems([
        item("apply_submission.claimed", "Sending an application through the company's job site"),
        item("application.status_changed", "Sending the application"),
        item(
          "apply_submission.submitted",
          "Submitted an application through the company's job site",
        ),
        item("application.status_changed", "Sent the application"),
        item("apply_submission.needs_human", "The application needs you"),
      ]).map((i) => i.line),
    ).toEqual(["Sending the application", "Sent the application", "The application needs you"]);
  });
});

describe("offersFill (NS-488)", () => {
  it("offers the extension's fill unless the API says the page may not be filled", () => {
    expect([offersFill({}), offersFill({ noFill: true })]).toEqual([true, false]);
  });

  it("reads the API's no-fill mark from the timeline", () => {
    const body = TimelineBody.parse({
      application: app({}),
      items: [],
      byHandUrl: "https://jobs.smartrecruiters.com/Initech/1001",
      noFill: true,
    });
    expect(offersFill(body)).toBe(false);
  });
});
