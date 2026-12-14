import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { StuckWork } from "../app/health/stuck-work";
import type { DeadLetterItem } from "./dead-letters";

const APP_ITEM: DeadLetterItem = {
  deadLetterId: "4d1e2a10-6b2c-4f0e-8a51-7c2b9d0e1f01",
  kind: "pipeline.answer_draft",
  reasonCode: "no_evidence",
  attempts: 1,
  deadAt: "2026-12-14T12:00:00.000Z",
  application: {
    applicationId: "app-1",
    jobTitle: "Backend Engineer",
    company: "Stripe",
  },
};

const SYSTEM_ITEM: DeadLetterItem = {
  deadLetterId: "4d1e2a10-6b2c-4f0e-8a51-7c2b9d0e1f02",
  kind: "jobs.poll",
  reasonCode: "poll_pass_failed",
  attempts: 3,
  deadAt: "2026-12-14T12:00:00.000Z",
};

describe("StuckWork", () => {
  it("puts job title, company and company logo ahead of the drafting sentence", () => {
    const html = renderToStaticMarkup(<StuckWork items={[APP_ITEM]} />);
    expect(html).toContain("/companies/stripe.com.png");
    expect(html).toContain('href="/pipeline/app-1"');
    const titleAt = html.indexOf("Backend Engineer");
    const companyAt = html.indexOf("Stripe");
    const whatAt = html.indexOf("Drafting an answer to an application question");
    const whyAt = html.indexOf(
      "It stopped after 1 try: none of your stories or resume lines answer the question.",
    );
    expect(titleAt).toBeGreaterThan(-1);
    expect(titleAt).toBeLessThan(companyAt);
    expect(companyAt).toBeLessThan(whatAt);
    expect(whatAt).toBeLessThan(whyAt);
  });

  it("uses icon buttons with accessible labels and tooltips for the three actions", () => {
    const html = renderToStaticMarkup(<StuckWork items={[APP_ITEM]} />);
    expect(html).toContain('aria-label="Try again: Backend Engineer at Stripe"');
    expect(html).toContain('title="Try again"');
    expect(html).toContain('aria-label="Stop trying: Backend Engineer at Stripe"');
    expect(html).toContain('title="Stop trying"');
    expect(html).toContain('aria-label="I&#x27;ll do it myself: Backend Engineer at Stripe"');
    expect(html).toContain('title="I&#x27;ll do it myself"');
    expect(html).not.toMatch(/<button[^>]*>Try again<\/button>/);
    expect(html).not.toMatch(/<button[^>]*>Stop trying<\/button>/);
    expect(html).not.toMatch(/<button[^>]*>I&#x27;ll do it myself<\/button>/);
  });

  it("renders system items with a fallback mark and step-forward link", () => {
    const html = renderToStaticMarkup(<StuckWork items={[SYSTEM_ITEM]} />);
    expect(html).toContain('class="stuck-mark"');
    expect(html).toContain("Checking your watched job boards for new jobs");
    expect(html).toContain('href="/settings/companies"');
    expect(html).toContain("Check companies to watch");
  });

  it("shows the empty state when nothing is stuck", () => {
    const html = renderToStaticMarkup(<StuckWork items={[]} />);
    expect(html).toContain("Nothing is stuck.");
    expect(html).not.toContain('class="stuck-legend"');
  });

  it("hides the card when hideWhenEmpty is set and nothing is stuck", () => {
    expect(renderToStaticMarkup(<StuckWork items={[]} card hideWhenEmpty />)).toBe("");
    const nonEmpty = renderToStaticMarkup(
      <StuckWork items={[APP_ITEM]} card hideWhenEmpty className="mt-8" />,
    );
    expect(nonEmpty).toContain('id="needs-your-attention"');
    expect(nonEmpty).toContain("Needs your attention");
    expect(nonEmpty).toContain("Backend Engineer");
  });
});
