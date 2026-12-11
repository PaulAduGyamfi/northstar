import { describe, expect, it } from "vitest";
import {
  anyRuleOn,
  type ResultsView,
  repliesNote,
  repliesState,
  resultRows,
  resultsNext,
  savedLine,
  showResults,
  variantWords,
  weekLines,
} from "./results";

// "Your results" on Activity (NS-414): the words for the API's counts and rates.

const few = { k: 1, n: 3, enough: false, rate: null, low: null, high: null };
const many = { k: 8, n: 20, enough: true, rate: 0.4, low: 0.22, high: 0.61 };

function view(over: Partial<ResultsView> = {}): ResultsView {
  return {
    week: { since: "2026-11-09", sent: 3, byNorthstar: 2, auto: 1 },
    saved: { applications: 9, minutes: 180, perApplication: 20 },
    bySource: [{ key: "greenhouse", replies: many, interviews: few }],
    byVariant: [{ key: "reworded", replies: few, interviews: few }],
    ...over,
  };
}

describe("weekLines", () => {
  it("says how many went out, how many Northstar sent and how many by Paul's rule", () => {
    expect(weekLines(view())).toEqual([
      "3 applications went out this week, since Monday.",
      "Northstar sent 2 of them, 1 with no click from you.",
    ]);
  });

  it("says when Northstar sent every one, all by Paul's rule", () => {
    expect(weekLines(view({ week: { since: "x", sent: 1, byNorthstar: 1, auto: 1 } }))).toEqual([
      "1 application went out this week, since Monday.",
      "Northstar sent it, all with no click from you.",
    ]);
  });

  it("says when Northstar sent every one and Paul's rule sent some", () => {
    expect(weekLines(view({ week: { since: "x", sent: 3, byNorthstar: 3, auto: 1 } }))).toEqual([
      "3 applications went out this week, since Monday.",
      "Northstar sent all of them, 1 with no click from you.",
    ]);
  });

  it("says plainly when nothing went out this week", () => {
    expect(weekLines(view({ week: { since: "x", sent: 0, byNorthstar: 0, auto: 0 } }))).toEqual([
      "Nothing went out yet this week.",
    ]);
  });

  it("names no sender when Paul sent them all himself", () => {
    expect(weekLines(view({ week: { since: "x", sent: 2, byNorthstar: 0, auto: 0 } }))).toEqual([
      "2 applications went out this week, since Monday.",
    ]);
  });
});

describe("savedLine", () => {
  it("says the time saved as an estimate, with the figure behind it", () => {
    expect(savedLine(view())).toBe(
      "About 3 hours saved so far. This is an estimate: 20 minutes for each application Northstar sent.",
    );
  });

  it("says minutes under an hour", () => {
    expect(savedLine(view({ saved: { applications: 2, minutes: 40, perApplication: 20 } }))).toBe(
      "About 40 minutes saved so far. This is an estimate: 20 minutes for each application Northstar sent.",
    );
  });

  it("says nothing before Northstar has sent an application", () => {
    expect(savedLine(view({ saved: { applications: 0, minutes: 0, perApplication: 20 } }))).toBe(
      null,
    );
  });
});

describe("resultRows", () => {
  it("names a job site in words and gives a percentage only with enough data", () => {
    expect(resultRows(view().bySource, "source")).toEqual([
      {
        label: "Greenhouse",
        replies: "Heard back: 40% (8 of 20; 22–61%)",
        interviews: "Asked to interview: 1 of 3, too few yet for a percentage",
      },
    ]);
  });

  it("names each resume in words and leaves out a code it doesn't know", () => {
    const groups = [
      { key: "tailored", replies: few, interviews: few },
      { key: "mystery", replies: few, interviews: few },
    ];
    expect(resultRows(groups, "variant").map((r) => r.label)).toEqual(["Resume made for the job"]);
  });

  it("has words for every resume the API sends", () => {
    expect(["tailored", "reworded", "edited"].map(variantWords)).toEqual([
      "Resume made for the job",
      "Resume reworded by Claude and checked",
      "Answers you edited before you approved",
    ]);
  });
});

describe("replies without Gmail (NS-425)", () => {
  it("says to connect Gmail instead of a count of 0 when Gmail isn't connected", () => {
    const off = repliesState({ connected: false, working: true }, 0);
    const none = { k: 0, n: 3, enough: false, rate: null, low: null, high: null };
    const groups = [{ key: "greenhouse", replies: none, interviews: none }];
    expect(resultRows(groups, "source", off)).toEqual([
      {
        label: "Greenhouse",
        replies: "Heard back: connect Gmail to see this",
        interviews: "Asked to interview: connect Gmail to see this",
      },
    ]);
  });

  it("keeps a count above 0 without Gmail, since those replies are real", () => {
    const off = repliesState({ connected: false, working: false }, null);
    const [row] = resultRows(view().bySource, "source", off);
    expect([row?.replies, row?.interviews]).toEqual([
      "Heard back: 40% (8 of 20; 22–61%)",
      "Asked to interview: 1 of 3, too few yet for a percentage",
    ]);
  });

  it("reads a broken Gmail sign-in as not connected", () => {
    expect(repliesState({ connected: true, working: false }, 3)).toEqual({
      kind: "not_connected",
    });
  });

  it("points to Gmail when it isn't connected, and to the Inbox when emails wait there", () => {
    expect([
      repliesNote({ kind: "not_connected" })?.href,
      repliesNote(repliesState({ connected: true, working: true }, 2)),
      repliesNote({ kind: "measured" }),
    ]).toEqual([
      "/settings/google",
      {
        line: "2 emails to check in the Inbox. They may be replies not counted yet.",
        href: "/inbox",
        label: "Check them in the Inbox",
      },
      null,
    ]);
  });

  it("keeps the numbers when it couldn't read whether Gmail is connected", () => {
    expect([repliesState(null, null), repliesState({ connected: true, working: true }, 0)]).toEqual(
      [{ kind: "measured" }, { kind: "measured" }],
    );
  });
});

describe("showResults (NS-425)", () => {
  it("hides the results until the first application went out", () => {
    expect([showResults(view({ bySource: [] })), showResults(view())]).toEqual([false, true]);
  });
});

describe("anyRuleOn (NS-425)", () => {
  it("counts the built-in rule as a rule that sends by itself", () => {
    expect([
      anyRuleOn(false, true),
      anyRuleOn(true, false),
      anyRuleOn(false, false),
      anyRuleOn(null, false),
      anyRuleOn(null, true),
    ]).toEqual([true, true, false, null, true]);
  });
});

describe("resultsNext", () => {
  it("points to applications to finish first, then To approve, before anything else (NS-432)", () => {
    expect([
      resultsNext(view(), true, { hands: 2, approvals: 3 }).href,
      resultsNext(view({ bySource: [] }), true, { hands: 0, approvals: 3 }).href,
      resultsNext(view(), false, { hands: 0, approvals: 0 }).href,
      resultsNext(view(), false, { hands: null, approvals: null }).href,
    ]).toEqual([
      "#needs-your-hands",
      "/approvals",
      "/settings/send-for-me",
      "/settings/send-for-me",
    ]);
  });

  it("never suggests a rule while the built-in rule already sends by itself", () => {
    expect(resultsNext(view(), anyRuleOn(false, true)).href).toBe("/pipeline/metrics");
  });

  it("points to jobs before anything was sent", () => {
    expect(resultsNext(view({ bySource: [] }), true).href).toBe("/jobs");
  });

  it("points to the queue when nothing went out this week", () => {
    expect(
      resultsNext(view({ week: { since: "x", sent: 0, byNorthstar: 0, auto: 0 } }), true).href,
    ).toBe("/pipeline?view=queue");
  });

  it("suggests letting Northstar send strong matches when no rule is on", () => {
    expect(resultsNext(view(), false)).toEqual({
      label: "Let Northstar send strong matches for you",
      href: "/settings/send-for-me",
    });
  });

  it("never suggests the rule when it couldn't be read, and points to every number", () => {
    expect([resultsNext(view(), null).href, resultsNext(view(), true).href]).toEqual([
      "/pipeline/metrics",
      "/pipeline/metrics",
    ]);
  });
});
