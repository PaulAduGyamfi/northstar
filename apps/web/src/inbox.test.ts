import { describe, expect, it } from "vitest";
import {
  applicationTitle,
  GRADE_REASON_WORDS,
  gradeWords,
  INBOX_EMPTY,
  type InboxApplicationView,
  InboxBody,
  kindWords,
  letterWords,
  originBadge,
  type ProposalView,
  proposalDecided,
  proposalProblem,
  proposalRows,
  queuedRows,
  statusWord,
  threadRows,
} from "./inbox";

// The inbox page's plain decisions (NS-165). Synthetic threads only.
const NOW = Date.parse("2026-11-25T14:00:00Z");

const APP: InboxApplicationView = {
  applicationId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  status: "rejected",
  startedBy: "northstar",
  submittedVia: "approved",
  threads: [
    {
      gmailThreadId: "aa01",
      gmailUrl: "https://mail.google.com/mail/u/0/#all/aa01",
      messages: 2,
      lastReceivedAt: "2026-11-25T12:00:00Z",
      step: "tag",
      vouchedBy: null,
      kind: null,
    },
    {
      gmailThreadId: "aa02",
      gmailUrl: "javascript:alert(1)",
      messages: 1,
      lastReceivedAt: "2026-11-25T13:59:30Z",
      step: "sender",
      vouchedBy: "company",
      kind: "interview_request",
    },
  ],
};

describe("threadRows", () => {
  it("summarizes an uncategorized conversation by stage without claiming an invite", () => {
    const thread = APP.threads[0] as InboxApplicationView["threads"][number];
    const [row] = threadRows(
      { ...APP, status: "in_process", threads: [{ ...thread, kind: "info_other" }] },
      NOW,
    );
    expect(row?.kind).toBe("Interview stage · 2 messages");
    expect(row?.unverified).toBe("Northstar couldn't confirm who sent it");
  });

  it("says how each thread was linked, its count, when, and that it isn't classified yet", () => {
    expect(threadRows(APP, NOW)).toEqual([
      {
        key: "aa01",
        href: "https://mail.google.com/mail/u/0/#all/aa01",
        messages: "2 messages",
        received: "last one 2 hours ago",
        linked: "Linked by the address Northstar gave this application",
        unverified: "Northstar couldn't confirm who sent it",
        kind: "Not sorted yet",
      },
      {
        key: "aa02",
        // Not an https Gmail link: the row shows no link at all.
        href: null,
        messages: "1 message",
        received: "last one just now",
        linked: "Linked by the company's own email address",
        unverified: "",
        kind: "They want to interview you",
      },
    ]);
  });

  it("warns when only the job site's mail vouched for the sender, never calling it the company (NS-345)", () => {
    const thread = { ...(APP.threads[1] as InboxApplicationView["threads"][number]) };
    const [row] = threadRows({ ...APP, threads: [{ ...thread, vouchedBy: "ats" }] }, NOW);
    expect(row?.unverified).toBe(
      "It came through the job site's mail, so Northstar can't be sure who sent it",
    );
  });

  it("says a thread whose newest message was verification mail was left alone (NS-271)", () => {
    const thread = { ...(APP.threads[0] as InboxApplicationView["threads"][number]) };
    const rows = threadRows({ ...APP, threads: [{ ...thread, kind: "verification" }] }, NOW);
    expect(rows.map((r) => r.kind)).toEqual(["Email with a code or sign-in link, left alone"]);
  });
});

describe("queuedRows", () => {
  it("says why a thread waits for Paul, and never links outside Gmail", () => {
    expect(
      queuedRows(
        [
          {
            gmailThreadId: "cc01",
            gmailUrl: "https://evil.example.com/#all/cc01",
            messages: 3,
            lastReceivedAt: "2026-11-24T14:00:00Z",
            reason: "ambiguous",
          },
        ],
        NOW,
      ),
    ).toEqual([
      {
        key: "cc01",
        href: null,
        messages: "3 messages",
        received: "last one 1 day ago",
        why: "This email could be about more than one of your applications",
      },
    ]);
  });
});

describe("originBadge", () => {
  it("says who started the application and how it went out", () => {
    const badge = (
      startedBy: InboxApplicationView["startedBy"],
      submittedVia: InboxApplicationView["submittedVia"],
    ) => originBadge({ startedBy, submittedVia });
    expect([
      badge("northstar", "auto"),
      badge("northstar", "approved"),
      badge("northstar", "handoff"),
      badge("northstar", "by_hand"),
      badge("northstar", null),
      badge("outside", "by_hand"),
      badge("recruiter_inbound", null),
      badge(null, null),
    ]).toEqual([
      "Started by Northstar · sent by a rule you set",
      "Started by Northstar · you approved",
      "Started by Northstar · you finished it",
      "Started by Northstar · you applied by hand",
      "Started by Northstar",
      "Outside Northstar",
      "From a recruiter",
      "Not sure who started it",
    ]);
  });
});

describe("application words", () => {
  it("titles an application by job and company, and shows a rejection as closed", () => {
    expect([
      applicationTitle(APP),
      applicationTitle({ jobTitle: null, company: null }),
      statusWord(APP),
    ]).toEqual(["Backend Engineer at Example Corp", "Untitled job", "Closed"]);
  });
});

describe("InboxBody", () => {
  it("refuses a status the app has no word for", () => {
    const body = { applications: [{ ...APP, status: "lost" }], queued: [] };
    expect(InboxBody.safeParse(body).success).toBe(false);
  });
});

describe("letterWords", () => {
  it("says what each letter means, and shows an unknown one as it is", () => {
    expect(["A", "B", "C", "D", "F", "E"].map(letterWords)).toEqual([
      "Great fit (A)",
      "Good fit (B)",
      "Fair fit (C)",
      "Poor fit (D)",
      "Not for you (F)",
      "E",
    ]);
  });
});

describe("gradeWords", () => {
  it("says the grade and each reason in words, and when there was little to go on", () => {
    expect([
      gradeWords({ grade: "B", reasons: ["title:exact", "pay:unknown"], confidence: "normal" }),
      gradeWords({ grade: "F", reasons: ["red_flag:upfront_fee"], confidence: "low" }),
      gradeWords({ grade: "C", reasons: ["mystery:code", "constructor"], confidence: "normal" }),
    ]).toEqual([
      "Good fit (B): the title matches, no pay given",
      "Not for you (F): asks for a fee (not much detail)",
      "Fair fit (C)",
    ]);
  });

  it("says the grader's own letter when Paul's learned weights changed it", () => {
    expect(
      gradeWords({
        grade: "B",
        systemGrade: "C",
        reasons: ["title:exact"],
        confidence: "normal",
      }),
    ).toBe("Good fit (B), changed from C by your own grades: the title matches");
  });

  it("has words for every reason a grade can give", () => {
    // RECRUITER_GRADE_REASONS in @northstar/domain, which the web app doesn't depend on; the API
    // refuses any other reason.
    const reasons = [
      "title:exact",
      "title:partial",
      "title:none",
      "title:unknown",
      "title:level_mismatch",
      "pay:ok",
      "pay:below",
      "pay:unknown",
      "place:ok",
      "place:mismatch",
      "place:unknown",
      "sender:agency",
      "sender:in_house",
      "sender:unknown",
      "personal:yes",
      "personal:no",
      "company:named",
      "company:unnamed",
      "dealbreaker",
      "red_flag:upfront_fee",
      "red_flag:sensitive_data",
      "red_flag:vague_role",
      "red_flag:unpaid_work",
    ];
    expect([
      reasons.filter((r) => !Object.hasOwn(GRADE_REASON_WORDS, r)),
      Object.keys(GRADE_REASON_WORDS).filter((k) => !reasons.includes(k)),
    ]).toEqual([[], []]);
  });

  it("adds the grade to a graded thread's row and nothing to an ungraded one", () => {
    const grade = { grade: "A" as const, reasons: ["title:exact"], confidence: "normal" as const };
    const rows = threadRows(
      {
        ...APP,
        threads: [
          { ...(APP.threads[0] as InboxApplicationView["threads"][number]), recruiterGrade: grade },
          APP.threads[1] as InboxApplicationView["threads"][number],
        ],
      },
      NOW,
    );
    const queued = queuedRows(
      [
        {
          gmailThreadId: "cc01",
          gmailUrl: "https://mail.google.com/mail/u/0/#all/cc01",
          messages: 1,
          lastReceivedAt: "2026-11-25T12:00:00Z",
          reason: "no_match",
          recruiterGrade: grade,
        },
      ],
      NOW,
    );
    expect([rows.map((r) => r.grade ?? null), queued[0]?.grade]).toEqual([
      ["Great fit (A): the title matches", null],
      "Great fit (A): the title matches",
    ]);
  });
});

describe("kindWords (NS-301)", () => {
  it("says each kind of email in a newcomer's words, and never shows a code", () => {
    expect([
      kindWords("confirmation"),
      kindWords("rejection"),
      kindWords("offer"),
      kindWords("something_new"),
      kindWords("constructor"),
      kindWords(null),
    ]).toEqual([
      "They got your application",
      "They closed the application",
      "An offer",
      "Other news about it",
      "Other news about it",
      "Not sorted yet",
    ]);
  });
  it("has its own words for every mail kind, never a code", () => {
    // MailKind in packages/domain (mail-status.ts); a kind added there must get words here.
    const kinds = [
      "confirmation",
      "rejection",
      "assessment",
      "interview_request",
      "scheduling",
      "recruiter_inbound",
      "follow_up_needed",
      "offer",
      "info_other",
    ];
    const words = kinds.map(kindWords);
    expect([new Set(words).size, words.some((w) => /_/.test(w))]).toEqual([9, false]);
  });
  it("says what an empty inbox will show", () => {
    expect(INBOX_EMPTY).toBe(
      "Emails about your applications show up here, grouped by job. That includes replies from companies and notes from recruiters. Northstar checks for new email while it is running. Nothing has come in yet.",
    );
  });
});

describe("emails that may change an application (NS-321 slice 2)", () => {
  const PROPOSAL: ProposalView = {
    gmailMessageId: "dd01",
    gmailUrl: "https://mail.google.com/mail/u/0/#all/dd00",
    applicationId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
    jobTitle: "Backend Engineer",
    company: "Example Corp",
    kind: "rejection",
    status: "submitted",
    filedStatus: "submitted",
    to: "rejected",
    reason: "sender_not_verified",
    proposedAt: "2026-11-25T12:00:00Z",
  };

  it("says what the email may mean and why Northstar asks, never 'rejected'", () => {
    expect(proposalRows([PROPOSAL], NOW)).toEqual([
      {
        key: "dd01",
        href: "https://mail.google.com/mail/u/0/#all/dd00",
        status: "submitted",
        title: "Backend Engineer at Example Corp",
        movedOn: null,
        kind: kindWords("rejection"),
        means: "It may mean the application is closed.",
        why: "Northstar couldn't check who sent it.",
        received: "found 2 hours ago",
      },
    ]);
  });

  it("says where the application stands now when it moved on since the email came", () => {
    const [row] = proposalRows([{ ...PROPOSAL, status: "in_process" }], NOW);
    expect([row?.status, row?.movedOn]).toEqual([
      "in_process",
      "It has moved on since this email came: it's now Interviewing.",
    ]);
  });

  it("says why it asks when only the job site's mail service vouched for the email", () => {
    const [row] = proposalRows([{ ...PROPOSAL, reason: "sender_is_job_site" }], NOW);
    expect(row?.why).toBe(
      "It came through the job site's mail, so Northstar couldn't check the company sent it.",
    );
  });

  it("leaves out an unknown reason and a link that isn't Gmail's", () => {
    const [row] = proposalRows(
      [{ ...PROPOSAL, reason: "something_new", gmailUrl: "https://example.com/x" }],
      NOW,
    );
    expect([row?.why, row?.href]).toEqual([null, null]);
  });

  it("words each choice and each refusal", () => {
    expect([
      proposalDecided("confirm"),
      proposalDecided("dismiss"),
      proposalProblem("already_decided"),
      proposalProblem("no_longer_applies"),
      proposalProblem("not_found"),
      proposalProblem("unavailable"),
      proposalProblem("odd"),
    ]).toEqual([
      "Moved. You can see it in Applications.",
      "Left as it was. It leaves this list.",
      "That was already decided, so nothing changed.",
      "The application moved on since you looked, so nothing changed. Reload the page to see it.",
      "That email isn't waiting anymore, so nothing changed.",
      "Northstar couldn't save that right now. Try again.",
      "That didn't go through. Try again.",
    ]);
  });
});
