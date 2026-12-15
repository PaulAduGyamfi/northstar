import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApprovalQueue } from "../app/approvals/approval-queue";
import { bankReviewState, batchItems, mayApprove, type QueueItem } from "./approvals";

// The Queue's card and rows as they first render (NS-296 slice 2). The router isn't used until a
// click, so a stand-in is enough.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, replace: () => {} }),
}));

const item = (requestId: string, kind: QueueItem["kind"]): QueueItem => ({
  requestId,
  kind,
  subject: `${kind}:${requestId}`,
  requestedAt: "2026-11-29T00:00:00Z",
  edited: false,
});
const items = [
  item("11111111-1111-4111-8111-111111111111", "application_package"),
  item("22222222-2222-4222-8222-222222222222", "email_reply"),
  item("33333333-3333-4333-8333-333333333333", "answer"),
];
const render = (focusId: string | null = null) =>
  renderToStaticMarkup(<ApprovalQueue items={items} focusId={focusId} />);

describe("the Queue's card (NS-296 slice 2)", () => {
  it("shows the number of waiting requests beside the heading and hides it for an empty queue", () => {
    expect(render()).toContain('<span class="badge" data-tone="info">3 waiting</span>');
    expect(renderToStaticMarkup(<ApprovalQueue items={[]} />)).not.toContain('class="badge"');
  });

  it("shows the oldest request with what approving does, and one main button", () => {
    const html = render();
    expect([
      html.includes('<h2 id="decision-title" tabindex="-1">Application</h2>'),
      html.includes("If you approve, Northstar can send this application for you"),
      html.match(/class="primary"/g)?.length,
    ]).toEqual([true, true, 1]);
  });

  it("lists the others as rows Paul can open, and folds several-at-once away", () => {
    const html = render();
    expect([
      html.includes("2 more are waiting"),
      html.match(/Look at this one/g)?.length,
      /<details class="fold queue-batch">\s*<summary>Decide several at once<\/summary>/.test(html),
    ]).toEqual([true, 2, true]);
  });

  it("puts the request a notification named on the card behind Show it (NS-296 slice 3)", () => {
    const html = render("22222222-2222-4222-8222-222222222222");
    expect([
      html.includes("Next up: Email reply"),
      html.includes("From your notification"),
      html.includes('id="show-next"'),
      html.includes(">Approve</button>"),
    ]).toEqual([true, true, true, false]);
  });

  it("never ticks the notification's request inside Decide several at once", () => {
    expect(render("22222222-2222-4222-8222-222222222222").includes('checked=""')).toBe(false);
  });

  it("starts with the reason box closed, and never shows an id or a subject", () => {
    const html = render();
    expect([
      html.includes("decline-reason"),
      html.includes("application_package:"),
      />[^<]*11111111-1111/.test(html),
    ]).toEqual([false, false, false]);
  });
});

describe("who each request is for (NS-296 slice 2b)", () => {
  it("keeps the stored grade with its request and leaves unrelated requests alone", () => {
    const scored = { ...item("one", "application_package"), fit: { score: 0, band: "skip" } };
    const html = renderToStaticMarkup(
      <ApprovalQueue items={[scored, item("two", "vault_reveal")]} />,
    );
    expect(html).toContain("Fit 0");
    expect(html).toContain('data-band="skip"');
    expect(html).not.toContain("Not scored yet");
  });

  it("names the job on the card and on each row, as text", () => {
    const named = items.map((i, n) => ({
      ...i,
      jobTitle: n === 0 ? "Backend Engineer" : "Data <b>Engineer</b>",
      company: "Example Corp",
    }));
    const html = renderToStaticMarkup(<ApprovalQueue items={named} focusId={null} />);
    expect([
      html.includes('<p class="who-for">For Backend Engineer at Example Corp</p>'),
      html.includes("for Data &lt;b&gt;Engineer&lt;/b&gt; at Example Corp"),
      html.includes("<b>Engineer</b>"),
    ]).toEqual([true, true, false]);
  });

  it("names an any-career-site application's site and account step on the card, without a click (NS-336)", () => {
    const withSite = items.map((i, n) =>
      n === 0 ? { ...i, site: { host: "careers.example.com", account: "create" as const } } : i,
    );
    const html = renderToStaticMarkup(<ApprovalQueue items={withSite} focusId={null} />);
    expect([
      html.includes("Job site: careers.example.com"),
      html.includes("Northstar will also make an account on this site"),
    ]).toEqual([true, true]);
  });

  it("shows no line at all when the names aren't known", () => {
    expect(render().includes("who-for")).toBe(false);
  });
});

describe("the Queue's keys and focus (NS-296 slice 3)", () => {
  it("says the keys once, under an open card, and not on a Next up card", () => {
    const hint = /Keys you can press: A to approve, N for not this one, U to undo\./g;
    expect([
      render().match(hint)?.length,
      render("22222222-2222-4222-8222-222222222222").includes("Keys you can press"),
    ]).toEqual([1, false]);
  });

  it("lets focus land on the card's heading, on the open card and on Next up", () => {
    const heading = /<h2 id="decision-title" tabindex="-1">/;
    expect([
      heading.test(render()),
      heading.test(render("22222222-2222-4222-8222-222222222222")),
    ]).toEqual([true, true]);
  });

  it("says nothing is waiting in a line focus can land on, with no keys hint", () => {
    const html = renderToStaticMarkup(<ApprovalQueue items={[]} focusId={null} />);
    expect([
      html.includes('id="queue-empty" tabindex="-1"'),
      html.includes("Nothing is waiting for you."),
      html.includes("Keys you can press"),
    ]).toEqual([true, true, false]);
  });

  it("shows an application's resume before its answers, still with one main button (NS-318)", () => {
    const html = render();
    const resume = html.indexOf("Open the resume");
    const answers = html.indexOf(">Show the answers</button>");
    expect([resume > -1, resume < answers, html.match(/class="primary"/g)?.length]).toEqual([
      true,
      true,
      1,
    ]);
  });

  it("starts the package preview row with an unopened, job-specific resume card", () => {
    const request = item("44444444-4444-4444-8444-444444444444", "application_package");
    const html = renderToStaticMarkup(
      <ApprovalQueue items={[{ ...request, jobTitle: "Analyst" }]} />,
    );
    expect(html).toMatch(
      /<div class="preview-actions"><button type="button"[^>]*aria-expanded="false"[^>]*>.*Analyst.*Open the resume/,
    );
    expect(html).not.toContain("The resume we sent");
    expect(html).not.toContain("<iframe");
  });

  it.each([
    ["application_package", "Show the answers"],
    ["email_reply", "Show the reply"],
    ["answer", "Show the answer"],
    ["prep_plan", "Show the plan"],
  ] as const)("puts %s's view button in the same row as every other kind", (kind, words) => {
    const html = renderToStaticMarkup(
      <ApprovalQueue items={[item("44444444-4444-4444-8444-444444444444", kind)]} />,
    );
    expect(
      html.includes(
        `<div class="preview-actions"><button type="button" class="secondary">${words}</button></div>`,
      ),
    ).toBe(true);
  });
});

describe("the daily digest card (NS-353)", () => {
  const routine = (requestId: string, kind: QueueItem["kind"]): QueueItem => ({
    ...item(requestId, kind),
    routine: true,
  });
  const mixed = [
    item("11111111-1111-4111-8111-111111111111", "application_package"),
    routine("22222222-2222-4222-8222-222222222222", "email_reply"),
    routine("33333333-3333-4333-8333-333333333333", "prep_plan"),
  ];

  it("gathers routine items on one card, off the one-by-one card and rows", () => {
    const html = renderToStaticMarkup(<ApprovalQueue items={mixed} />);
    expect([
      html.includes('<h2 id="digest-title">Quick items</h2>'),
      html.includes("2 quick items are waiting."),
      html.includes(">Approve all 2</button>"),
      html.includes(">Turn down all 2</button>"),
      html.includes('<h2 id="decision-title" tabindex="-1">Application</h2>'),
      // The one-by-one rows hold nothing more: both others are in the digest.
      html.includes("more is waiting") || html.includes("more are waiting"),
      html.match(/class="primary"/g)?.length,
    ]).toEqual([true, true, true, true, true, false, 1]);
  });

  it("offers each drafted answer's text and holds Approve until it is read", () => {
    const html = renderToStaticMarkup(
      <ApprovalQueue
        items={[
          item("11111111-1111-4111-8111-111111111111", "application_package"),
          routine("33333333-3333-4333-8333-333333333333", "answer"),
        ]}
      />,
    );
    const digest = html.slice(html.indexOf('id="digest-title"'));
    expect([
      digest.includes(">Show the answer</button>"),
      // One way in per row (#574 item 9c): an answer's row has no "Look at this one".
      digest.includes("Look at this one"),
      /<button type="button" class="secondary" disabled="">.*?Show the answer first<\/button>/.test(
        digest,
      ),
      digest.includes('class="queue-rest digest-rows"'),
    ]).toEqual([true, false, true, true]);
  });

  it("shows no digest card when nothing routine waits", () => {
    expect(render()).not.toContain("digest-title");
  });

  it("puts a notification's routine request on the one-by-one card, not in the digest", () => {
    const html = renderToStaticMarkup(
      <ApprovalQueue items={mixed} focusId="33333333-3333-4333-8333-333333333333" />,
    );
    expect([
      html.includes("1 quick item is waiting."),
      html.includes(">Approve it</button>"),
    ]).toEqual([true, true]);
  });
});

describe("answer-bank review context", () => {
  const ruleItem = { ...item("rule", "application_package"), readAnswersFirst: true };
  it("shows rule provenance without claiming human verification", () => {
    const html = renderToStaticMarkup(
      <ApprovalQueue items={[ruleItem, item("reply", "email_reply")]} />,
    );
    expect(html).toContain("Saved by a rule");
    expect(html).toContain("Needs your review");
    expect(html).toContain("1 item can be reviewed together");
    expect(html).toContain("Applications with answers saved by a rule are not in this list");
    expect(html).not.toContain("verified in bank");
  });
  it("lists verified packages without lifting the other approval holds", () => {
    const verified = { ...ruleItem, verifiedForBatch: true as const };
    expect(
      batchItems([
        verified,
        { ...verified, byHandOffered: true },
        { ...verified, coverLetter: "current" },
        { ...verified, extraFiles: ["Sample"] },
      ]),
    ).toEqual([verified]);
    expect(mayApprove(verified, new Set())).toBe(false);
    const html = renderToStaticMarkup(
      <ApprovalQueue items={[verified, item("reply", "email_reply")]} />,
    );
    expect(html).toContain("Verified for batch review");
    expect(html).toContain("Verified answers");
    const grouped = renderToStaticMarkup(
      <ApprovalQueue items={[verified, { ...verified, requestId: "second" }]} />,
    );
    expect(grouped.split('class="fold queue-batch"')[0]).toContain("Verified answers");
    expect(grouped).toContain("Approve all in this group (1)");
  });
  it("opening answers changes the context without making the package batchable", () => {
    expect(bankReviewState(ruleItem, true)?.status).toBe("Answers opened");
    expect(mayApprove(ruleItem, new Set())).toBe(false);
    expect(mayApprove(ruleItem, new Set([ruleItem.requestId]))).toBe(true);
    expect(batchItems([ruleItem])).toEqual([]);
    expect(bankReviewState(item("ordinary", "application_package"), true)).toBeNull();
  });
});

it("does not claim everything is clear when other Review sections have work or could not load", () => {
  const html = renderToStaticMarkup(<ApprovalQueue items={[]} onlyApprovals={false} />);
  expect(html).toContain("No approvals pending.");
  expect(html).not.toContain("Nothing is waiting for you.");
});
