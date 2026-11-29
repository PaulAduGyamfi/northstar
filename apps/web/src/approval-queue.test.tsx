import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApprovalQueue } from "../app/approvals/approval-queue";
import type { QueueItem } from "./approvals";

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
  it("shows the oldest request with what approving does, and one main button", () => {
    const html = render();
    expect([
      html.includes('<h2 id="decision-title">Application</h2>'),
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

  it("opens with the request a notification named, ready to decide", () => {
    const html = render("22222222-2222-4222-8222-222222222222");
    expect([
      html.includes('<h2 id="decision-title">Email reply</h2>'),
      html.includes("From your notification"),
      html.includes(">Approve</button>"),
    ]).toEqual([true, true, true]);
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

  it("shows no line at all when the names aren't known", () => {
    expect(render().includes("who-for")).toBe(false);
  });
});
