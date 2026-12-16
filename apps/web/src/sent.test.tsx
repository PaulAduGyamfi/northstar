import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ApplicationPage from "../app/pipeline/[id]/page";
import { WhatWasSent } from "../app/pipeline/[id]/what-was-sent";
import {
  approvedLine,
  confirmationLead,
  NO_ANSWERS,
  NO_COPY,
  noCopyLine,
  resumeWarning,
  type SentBody,
  sentLine,
} from "./sent";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// "What was sent" in words (NS-327 slice 2). Invented answers only. A fixed zone, so the time
// words don't depend on the machine's.
const ZONE = "UTC";
const BODY: SentBody = {
  sentAt: "2026-12-03T10:00:00Z",
  ats: "greenhouse",
  approvedBy: "you",
  confirmation: "Thanks for applying!",
  answers: [{ label: "Would you relocate?", value: "Yes" }],
  requestId: "5b2e9c40-1a3d-4f6e-8b72-9c0d1e2f3a41",
  sameResume: true,
};

describe("sentLine", () => {
  it("says the site and how long ago it went out today", () => {
    expect(sentLine(BODY, new Date("2026-12-03T12:30:00Z"), ZONE)).toBe(
      "Northstar sent it on Greenhouse 2 hours ago.",
    );
  });

  it("puts an older day into the sentence with on", () => {
    const line = sentLine(
      { ...BODY, sentAt: "2026-10-01T15:00:00Z" },
      new Date("2026-12-03T12:00:00Z"),
      ZONE,
    );
    expect(line.startsWith("Northstar sent it on Greenhouse on Oct 1 at ")).toBe(true);
  });

  it("names an unknown site as a job site, never its code", () => {
    expect(sentLine({ ...BODY, ats: "mystery" }, new Date("2026-12-03T10:00:20Z"), ZONE)).toBe(
      "Northstar sent it on a job site just now.",
    );
  });
});

describe("approvedLine", () => {
  it("says whose OK it went out on", () => {
    expect([approvedLine(BODY), approvedLine({ ...BODY, approvedBy: "rule" })]).toEqual([
      "It went out with your OK.",
      "It went out with an OK from one of your rules.",
    ]);
  });
});

describe("confirmationLead", () => {
  it("says when the site's last page had no words", () => {
    expect(confirmationLead({ ...BODY, confirmation: null })).toBe(
      "The job site's last page had no words to show.",
    );
  });
});

describe("resumeWarning", () => {
  it("warns only when another resume went out than the one approved", () => {
    expect([
      resumeWarning({ ...BODY, sameResume: false }),
      resumeWarning(BODY),
      resumeWarning({ ...BODY, sameResume: null }),
    ]).toEqual(["The resume that went out isn't the one you approved.", null, null]);
  });
});

describe("noCopyLine", () => {
  it("says there is no copy only for a status reached once it went out", () => {
    expect([
      noCopyLine("submitted"),
      noCopyLine("confirmed"),
      noCopyLine("in_process"),
      noCopyLine("offer"),
      noCopyLine("rejected"),
      noCopyLine("queued"),
    ]).toEqual([NO_COPY, NO_COPY, NO_COPY, NO_COPY, null, null]);
  });

  it("never says who sent it, since Northstar may have sent it with no copy kept", () => {
    expect(/\byou\b/i.test(NO_COPY)).toBe(false);
  });
});

describe("the full application page", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function page(status: string, receipt: SentBody | number, withJob = true) {
    const id = "13acb3f3-95c8-41df-85aa-9e26c7df5790";
    const paths: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path === "/applications/timeline")
        return Response.json({
          application: {
            applicationId: id,
            jobId: withJob ? "7b509e39-7d81-4376-b974-33d171ebfc74" : undefined,
            jobTitle: "Customer Success Engineer",
            company: "Example",
            status,
            ats: "greenhouse",
            fitScore: 85,
            fitBand: "queue",
            createdAt: BODY.sentAt,
            updatedAt: BODY.sentAt,
          },
          items: [],
        });
      if (path === "/applications/sent")
        return typeof receipt === "number"
          ? new Response(null, { status: receipt })
          : Response.json(receipt);
      return new Response(null, { status: 404 });
    });
    const html = renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id }) }));
    expect(paths).not.toContain("/jobs/resume");
    expect(paths).not.toContain("/approvals/resume");
    expect(html).not.toContain("<iframe");
    return html;
  }

  it.each(["queued", "awaiting_approval", "needs_human"])(
    "offers the job resume on demand for %s without claiming it went out",
    async (status) => {
      const html = await page(status, 404);
      expect(html).toContain("Current resume for this job");
      expect(html.match(/Open the resume/g)).toHaveLength(1);
      expect(html).not.toContain("What was sent");
      expect(html.indexOf("Open the resume")).toBeLessThan(html.indexOf("What happened"));
    },
  );

  it("links to the job description and match evidence when the application names a job", async () => {
    expect(await page("queued", 404)).toContain(
      'href="/jobs/7b509e39-7d81-4376-b974-33d171ebfc74"',
    );
    expect(await page("submitted", BODY, false)).not.toContain("See the job");
  });

  it.each([true, false, null])(
    "prefers the receipt to the current job file (match %s)",
    async (sameResume) => {
      const html = await page("submitted", { ...BODY, sameResume });
      expect(html).toContain(sameResume ? "The resume we sent" : "The approved resume");
      expect(html.match(/Open the resume/g)).toHaveLength(1);
      expect(html).not.toContain("Current resume for this job");
      expect(html.indexOf("Open the resume")).toBeLessThan(html.indexOf("Your answers"));
    },
  );

  it("keeps the current file separate from missing or unreadable proof", async () => {
    for (const status of [404, 503]) {
      const html = await page("submitted", status);
      expect(html).toContain("Current resume for this job");
      expect(html).not.toContain("The resume we sent");
      expect(html).toContain(status === 404 ? NO_COPY : "What was sent can&#x27;t be read");
    }
  });

  it("never substitutes an application ID for a missing job ID on older timelines", async () => {
    expect(await page("queued", 404, false)).not.toContain("Open the resume");
    expect(await page("submitted", BODY, false)).toContain("The resume we sent");
  });
});

describe("WhatWasSent", () => {
  // React writes an apostrophe as &#x27; in markup.
  const inHtml = (text: string) => text.replaceAll("'", "&#x27;");
  const render = (body: SentBody, jobTitle: string | null = "Customer Success Engineer") =>
    renderToStaticMarkup(
      <WhatWasSent body={body} jobTitle={jobTitle} now={new Date("2026-12-03T12:30:00Z")} />,
    );

  it("shows the site's words and each answer as text, never as markup", () => {
    const html = render({
      ...BODY,
      confirmation: "<b>Thanks</b>",
      answers: [{ label: "Q <i>1</i>", value: "A & B" }],
    });
    expect([
      html.includes("&lt;b&gt;Thanks&lt;/b&gt;"),
      html.includes("Q &lt;i&gt;1&lt;/i&gt;"),
      html.includes("A &amp; B"),
      html.includes("<b>"),
    ]).toEqual([true, true, true, false]);
  });

  it("says there were no questions when nothing was answered", () => {
    expect(render({ ...BODY, answers: [] }).includes(NO_ANSWERS)).toBe(true);
  });

  it("warns by the resume card only when another resume went out", () => {
    const warn = inHtml("The resume that went out isn't the one you approved.");
    expect([
      render({ ...BODY, sameResume: false }).includes(warn),
      render(BODY).includes(warn),
    ]).toEqual([true, false]);
  });

  it("offers the resume behind a button, not in the page", () => {
    const html = render(BODY);
    expect(html).toContain("The resume we sent");
    expect(html).toContain("Customer Success Engineer");
    expect(html).toMatch(/<button [^>]*aria-expanded="false"[^>]*>.*Open the resume.*<\/button>/);
    expect(html.indexOf("Open the resume")).toBeLessThan(html.indexOf("Northstar sent it"));
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain(BODY.requestId);
  });

  it("keeps the approved copy distinct when the sent file differs or cannot be verified", () => {
    for (const sameResume of [false, null]) {
      const html = render({ ...BODY, sameResume }, null);
      expect(html).not.toContain("The resume we sent");
      expect(html).toContain("The approved resume");
      expect(html).toContain("Open the resume");
    }
  });

  it("renders the job title as text, including on the miniature page", () => {
    const html = render(BODY, "Customer <b>Success</b>");
    expect(html).not.toContain("<b>Success</b>");
    expect(html.match(/Customer &lt;b&gt;Success&lt;\/b&gt;/g)).toHaveLength(2);
  });
});
