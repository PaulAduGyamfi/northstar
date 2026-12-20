import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NeedsYourHands } from "../app/needs-your-hands";
import { BrowserSaw } from "../app/pipeline/[id]/browser-saw";
import { FORWARD_WORDS, type HandoffItem, handoffCards } from "./handoffs";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const item: HandoffItem = {
  handoffId: "stop-1",
  applicationId: "app-1",
  ats: "generic",
  reason: "login",
  pressed: false,
  applyUrl: "https://careers.example.com/jobs/1",
  createdAt: "2026-12-14T12:00:00Z",
  company: "Stripe",
  jobTitle: "Backend Engineer",
};

function render(over: Partial<HandoffItem> = {}) {
  const cards = handoffCards([{ ...item, ...over }], true, [
    {
      applicationId: "app-2",
      company: "Stripe",
      jobTitle: "Backend Engineer",
      fitScore: 72,
      fitBand: "suggest",
    },
    {
      applicationId: "app-1",
      company: "Stripe",
      jobTitle: "Backend Engineer",
      fitScore: 93,
      fitBand: "queue",
    },
  ]);
  const html = renderToStaticMarkup(<NeedsYourHands cards={cards} />);
  const [visible, options] = html.split('id="finish-options-stop-1"');
  return { html, visible, options };
}

describe("Finish it yourself", () => {
  it("shows one browser preview trigger on the application page before other options", () => {
    const cards = handoffCards([{ ...item, reason: "form_changed" }], true, []);
    const html = renderToStaticMarkup(
      <NeedsYourHands
        cards={cards}
        onApplicationPage
        browserEvidence={<BrowserSaw applicationId={item.applicationId} />}
      />,
    );
    const [visible] = html.split('id="finish-options-stop-1"');
    expect(visible).toContain('aria-haspopup="dialog" aria-label="See what the browser saw"');
    expect(html.match(/aria-label="See what the browser saw"/g)).toHaveLength(1);
    expect(visible).toContain("See what the browser saw</button>");
    expect(visible).not.toContain("Browser preview</span>");
    expect(html).toContain("<dialog");
  });
  it("shows the matching application’s grade, employer and title with its main step", () => {
    const { visible, options } = render({ company: null, jobTitle: null });
    expect(visible).toContain("/companies/stripe.com.png");
    expect(visible).toContain('href="/pipeline/app-1"');
    expect(visible).toContain(">Stripe</span><strong>Backend Engineer</strong>");
    expect(visible).toContain("Fit 93");
    expect(visible).not.toContain("Fit 72");
    expect(visible).toContain('aria-label="Open the site: Backend Engineer at Stripe"');
    expect(visible).toContain('aria-expanded="false"');
    expect(options).toContain("hidden");
    expect(options).toContain("I gave up");
    expect(options).toContain(FORWARD_WORDS.retry);
  });

  it("keeps both outcomes, the warning and ways to check in view after a press", () => {
    const { visible, html } = render({ reason: "no_confirmation", pressed: true });
    expect(visible).toContain(FORWARD_WORDS.notSentWarning);
    expect(visible).toContain(FORWARD_WORDS.wentThrough);
    expect(visible).toContain("Prepare again");
    expect(visible).toContain("Mark as sent");
    expect(visible).toContain('aria-describedby="finish-warning-stop-1"');
    expect(visible).toContain("See what the browser saw");
    expect(visible).toContain('href="https://careers.example.com/jobs/1"');
    expect(html).not.toContain(FORWARD_WORDS.confirm);
    expect(html).not.toContain("Pre-fill");
  });

  it("keeps the question, Answer it and Try again now visible together", () => {
    const { visible } = render({
      reason: "unmapped_required",
      missing: { labels: ["When can you start?"], others: 0 },
    });
    expect(visible).toContain("When can you start?");
    expect(visible).toContain('href="/pipeline/app-1/answers"');
    expect(visible).toContain(FORWARD_WORDS.answer);
    expect(visible).toContain(FORWARD_WORDS.retry);
  });

  it("prioritizes the actual question and keeps next-time help under that job’s options", () => {
    const { visible, options } = render({
      reason: "unmapped_required",
      missing: { labels: ["Which shifts can you work?"], others: 2 },
    });
    expect(visible).toContain("Which shifts can you work?");
    expect(visible).toContain("And 2 more.");
    expect(visible).not.toContain("Save answers for next time");
    expect(visible).not.toContain(FORWARD_WORDS.retryAfter);
    expect(visible).toContain('aria-label="Other options: Backend Engineer at Stripe"');
    expect(options).toContain('href="/settings/answers"');
    expect(options).toContain(FORWARD_WORDS.retryAfter);
  });

  it("gives one warning before a decision and keeps both checks next to it", () => {
    const { visible } = render({ reason: "no_confirmation", pressed: true });
    expect(visible?.match(/site or your email/gi)).toHaveLength(1);
    expect(visible).toContain('href="/pipeline/app-1#browser-saw"');
    expect(visible).toContain(FORWARD_WORDS.notSentWarning);
  });

  it("groups the live preview with the site before either decision on the application page", () => {
    const cards = handoffCards([{ ...item, reason: "no_confirmation", pressed: true }], true);
    const html = renderToStaticMarkup(
      <NeedsYourHands
        cards={cards}
        onApplicationPage
        browserEvidence={<BrowserSaw applicationId={item.applicationId} />}
      />,
    );
    const visible = html.split('id="finish-options-stop-1"')[0] ?? "";
    expect(visible.match(/No receipt yet/g)).toHaveLength(1);
    expect(visible).not.toContain("Finish it yourself");
    expect(visible.match(/avoid applying twice/g)).toHaveLength(1);
    expect(visible.match(/aria-haspopup="dialog"/g)).toHaveLength(1);
    expect(visible).toMatch(/Open site.*aria-haspopup="dialog".*Mark as sent.*Prepare again/s);
  });

  it("keeps the site, password link and unsent status with the account step", () => {
    const { visible } = render({ stage: "account", reason: "account" });
    expect(visible).toContain("Nothing was sent");
    expect(visible).toContain('href="https://careers.example.com/jobs/1"');
    expect(visible).toContain('href="/settings/accounts"');
    expect(visible).toContain("My account is ready");
    expect(visible).not.toContain(FORWARD_WORDS.retry);
  });

  it("uses the application page identity without a second job link or repeated grade", () => {
    const cards = handoffCards([item], true);
    const html = renderToStaticMarkup(<NeedsYourHands cards={cards} onApplicationPage />);
    expect(html).toContain("Finish it yourself");
    expect(html).toContain("Job site form: a sign-in");
    expect(html).not.toContain('href="/pipeline/app-1"');
    expect(html).not.toContain("job-grade");
  });

  it("keeps the email step visible on the application itself, including after a send attempt", () => {
    for (const pressed of [false, true]) {
      const cards = handoffCards([{ ...item, reason: "mfa", stage: "form", pressed }], true);
      const [visible] = renderToStaticMarkup(
        <NeedsYourHands cards={cards} onApplicationPage />,
      ).split('id="finish-options-stop-1"');
      expect(visible).toContain(
        pressed ? "email check after" : "Use the code or link in your email.",
      );
      if (pressed) expect(visible).toContain(FORWARD_WORDS.notSentWarning);
      else expect(visible).toContain("verified it, try again");
    }
  });

  it("preserves help without a score or safe link", () => {
    const cards = handoffCards([{ ...item, applyUrl: "javascript:alert(1)" }], false);
    const html = renderToStaticMarkup(<NeedsYourHands cards={cards} />);
    expect(html).toContain("/companies/stripe.com.png");
    expect(html).toContain("Job site form: a sign-in");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("Not scored yet");
    expect(html).toContain("Fit unavailable");
    expect(html).toContain("No safe link to open");
    expect(html).toContain("See what the browser saw");
  });
});
