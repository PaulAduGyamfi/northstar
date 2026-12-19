import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import ApplicationPage from "../app/pipeline/[id]/page";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const id = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const postingUrl = "https://jobs.example.com/role";
const now = "2026-11-25T12:00:00.000Z";

afterEach(() => vi.unstubAllGlobals());

async function page(
  status: string,
  progress: unknown,
  items: unknown[] = [],
  settings?: { field: string; reason: string }[],
  timeline: unknown[] = [],
  questions?: unknown[],
  posting: string | null = postingUrl,
  saved?: unknown[],
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      switch (new URL(url).pathname) {
        case "/applications/timeline":
          return Response.json({
            application: {
              applicationId: id,
              jobTitle: "Engineer",
              company: "Example",
              ats: "greenhouse",
              status,
              fitScore: null,
              fitBand: null,
              createdAt: now,
              updatedAt: now,
              progress,
            },
            items: timeline,
            postingUrl: posting,
          });
        case "/applications/questions":
          return Response.json({
            saved,
            questions: questions ?? [
              {
                fieldName: "question_1",
                question: "Why do you want this job?",
                maxLength: 300,
                waiting: false,
                draft: { requestId: id, text: "I build tools that help teams work together." },
              },
            ],
            ...(settings ? { settings } : {}),
          });
        case "/handoffs":
          return Response.json({ items });
        default:
          return new Response(null, { status: 404 });
      }
    }),
  );
  return renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id }) }));
}

it.each(["not_a_form", "no_form", "no_apply_page"])(
  "offers a posting check and a retry for %s",
  async (code) => {
    const html = await page("queued", { step: "needs_you", needs: { [code]: 1 } });
    expect(html).toContain(`href="${postingUrl}" target="_blank" rel="noopener noreferrer"`);
    expect(html).toContain("Open the job posting");
    expect(html).toContain("remove this job from your queue first");
    expect(html).toContain("Try again now");
    expect(html).not.toContain("Save your missing details");
    expect(html).not.toContain("Northstar prepares the application next");
    expect(html).not.toContain("Some steps on this form");
    expect(html).not.toContain("I applied");
  },
);

it.each([null, "http://jobs.example.com/job", "javascript:alert(1)"])(
  "keeps a retry without an unsafe or missing posting link (%s)",
  async (posting) => {
    const html = await page(
      "package_ready",
      { step: "needs_you", needs: { not_a_form: 1 } },
      [],
      undefined,
      [],
      undefined,
      posting,
    );
    expect(html).not.toContain("Open the job posting");
    expect(html).toContain("Try again now");
    expect(html).toContain("careers page");
  },
);

it("does not ask Northstar to retry a site where the user must apply by hand", async () => {
  const html = await page("queued", { step: "needs_you", needs: { apply_by_hand: 1 } });
  expect(html).toContain("I applied");
  expect(html).not.toContain("Try again now");
});

it("shows fixes for missing details and required fields on the same application", async () => {
  const html = await page("queued", {
    step: "needs_you",
    needs: { no_phone: 1, no_bank_answer: 1, unmapped_required: 1 },
  });
  expect(html).toContain("add your phone number");
  expect(html).toContain("review a field Northstar cannot fill");
  expect(html).toContain('href="/settings/contact"');
  expect(html).toContain("Why do you want this job?");
  expect(html).toContain("I build tools that help teams work together.");
  expect(html).toContain("Save and use this answer");
  expect(html).toContain("Try again now");
  expect(html).not.toContain(`href="${postingUrl}"`);
});

it("shows an inline dropdown when the only stop is an unmapped required field", async () => {
  const html = await page(
    "queued",
    { step: "needs_you", needs: { unmapped_required: 1 } },
    [],
    undefined,
    [],
    [
      {
        fieldName: "onsite",
        question: "Can you work on site?",
        maxLength: null,
        waiting: false,
        options: ["Yes", "No"],
      },
    ],
  );
  expect(html).toContain('for="answer-onsite"');
  expect(html).toContain("Can you work on site?");
  expect(html).toContain('<option value="No">No</option>');
  expect(html).toContain("Save and use this answer");
});

// Robustness pass 2026-12-10 (#794): a question Northstar can't fix now has a way out.
it("offers the job's posting, the resume and I applied when a question can't be fixed here", async () => {
  const html = await page("queued", { step: "needs_you", needs: { not_a_choice: 1 } });
  expect(html).toContain("Or apply on the job site yourself");
  expect(html).toContain(`href="${postingUrl}"`);
  expect(html).toContain("Download your resume for this job");
  expect(html).toContain("I applied");
});

it("shows only this application's handoff and asks the user to check an uncertain send", async () => {
  const item = {
    handoffId: id,
    applicationId: id,
    applyUrl: postingUrl,
    ats: "greenhouse",
    reason: "no_confirmation",
    createdAt: now,
  };
  const html = await page("needs_human", { step: "your_hands", needs: null }, [
    item,
    { ...item, applicationId: "other", applyUrl: "https://other.example.com/form" },
  ]);
  expect(html).toContain("the site gave no clear receipt");
  expect(html).toContain("No receipt yet");
  expect(html).toContain("Check the site or your email to avoid applying twice.");
  expect(html).toContain(`href="${postingUrl}"`);
  // NS-420: both outcomes stay visible alongside the duplicate warning before any retry.
  expect(html).toContain("Mark as sent");
  expect(html).toContain("Prepare again");
  expect(html.indexOf("avoid applying twice")).toBeLessThan(html.indexOf("Prepare again"));
  expect(html).not.toContain("Yes, prepare it again");
  expect(html).toContain("I gave up");
  expect(html).not.toContain("Pre-fill");
  expect(html).not.toContain("other.example.com");
});

it("shows the recorded stop reason beside a needs-human status even when no handoff card exists", async () => {
  const html = await page("needs_human", { step: "your_hands", needs: null }, [], undefined, [
    {
      occurredAt: now,
      type: "apply_submission.needs_human",
      actor: "agent:apply",
      line: "Finish it yourself: the site gave no clear receipt",
    },
  ]);
  expect(html).toContain("Finish it yourself: the site gave no clear receipt");
  expect(html).toContain("See What the browser saw below.");
});

it("says when a needs-human application has no recorded reason", async () => {
  const html = await page("needs_human", { step: "your_hands", needs: null });
  expect(html).toContain("Northstar did not record why this stopped.");
});

// #794: a required choice question nothing stored answers gets the same way out.
it("offers the job site for a choice question nothing stored answers", async () => {
  const html = await page("queued", { step: "needs_you", needs: { no_choice_answer: 1 } });
  expect([
    html.includes("Or apply on the job site yourself"),
    html.includes(`href="${postingUrl}"`),
  ]).toEqual([true, true]);
});

it("names each factual answer the form waits on and links to it in Settings", async () => {
  const html = await page(
    "queued",
    { step: "needs_you", needs: { no_setting: 1, no_qualifier: 1 } },
    [],
    [
      { field: "willing_to_relocate", reason: "no_setting" },
      { field: "work_authorization", reason: "no_qualifier" },
      { field: "a_key_from_later", reason: "no_setting" },
    ],
  );
  expect([
    html.includes('href="/settings/answers#answer-willing_to_relocate-question"'),
    html.includes("Would you move for the right job?"),
    html.includes('href="/settings/answers#answer-work_authorization-question"'),
    html.includes("Add one for the country, skill or company this form names."),
    html.includes("a_key_from_later"),
    html.includes(`href="${postingUrl}"`),
  ]).toEqual([true, true, true, true, false, false]);
});

it("links a missing cover letter to Settings instead of saying it is unsupported", async () => {
  const html = await page("queued", { step: "needs_you", needs: { cover_letter: 1 } });
  expect(html).toContain('href="/settings/cover-letter"');
  expect(html).toContain("Add your cover letter");
  expect(html).not.toContain("Some steps on this form are beyond what Northstar can fill.");
});

it("shows open submission failures and diagnostic timeout details on the application page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      switch (new URL(url).pathname) {
        case "/applications/timeline":
          return Response.json({
            application: {
              applicationId: id,
              jobTitle: "Engineer",
              company: "Example",
              ats: "greenhouse",
              status: "needs_human",
              fitScore: null,
              fitBand: null,
              createdAt: now,
              updatedAt: now,
              progress: { step: "your_hands", needs: null },
              stop: {
                reason: "driver_error",
                pressed: false,
                steps: [{ step: "open", outcome: "timed_out" }],
              },
            },
            items: [],
            openFailures: [
              {
                deadLetterId: id,
                kind: "apply.submission",
                reasonCode: "gave_up_daily_cap_reached",
                attempts: 2,
                deadAt: now,
              },
            ],
            postingUrl,
          });
        case "/handoffs":
          return Response.json({ items: [] });
        default:
          return new Response(null, { status: 404 });
      }
    }),
  );
  const html = renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id }) }));
  expect(html).toContain("The job site timed out while opening the form");
  expect(html).toContain("Tried to open the form, but the site took too long.");
  expect(html).toContain("today&#x27;s daily sending limit stayed full");
  expect(html).toContain('href="/health#needs-your-attention"');
});

it.each([true, false])("keeps pauses visible alongside an undo wait (%s)", async (undo) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      switch (new URL(url).pathname) {
        case "/applications/timeline":
          return Response.json({
            application: {
              applicationId: id,
              jobTitle: "Engineer",
              company: "Example",
              ats: "greenhouse",
              status: "awaiting_approval",
              fitScore: 92,
              fitBand: "queue",
              createdAt: now,
              updatedAt: now,
              progress: { step: "waiting", needs: null },
              blocker: {
                stage: "approved_waiting",
                reasons: [
                  ...(undo ? ["undo_window_open"] : []),
                  "sending_paused",
                  "site_cooling_down",
                ],
                retryAt: undo ? now : null,
              },
            },
            items: [],
            postingUrl,
          });
        default:
          return new Response(null, { status: 404 });
      }
    }),
  );
  const html = renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id }) }));
  expect(html.match(/role="timer"/g) ?? []).toHaveLength(undo ? 1 : 0);
  expect(html).not.toContain("Ready to try again now.");
  expect(html).not.toContain("Tries again in about");
  expect(html).toContain("Approved, waiting");
  expect(html).toContain("Approved, waiting to send");
  expect(html).toContain("Sending applications is paused.");
  expect(html).toContain("This job site had recent errors, so Northstar is waiting.");
  expect(html).toContain('href="/health#pause-or-resume"');
  expect(html).not.toContain("Open for review");
});

it("shows why an application waiting for OK did not auto-submit", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      switch (new URL(url).pathname) {
        case "/applications/timeline":
          return Response.json({
            application: {
              applicationId: id,
              jobTitle: "Engineer",
              company: "Example",
              ats: "greenhouse",
              status: "awaiting_approval",
              fitScore: 76,
              fitBand: "suggest",
              createdAt: now,
              updatedAt: now,
              progress: { step: "waiting", needs: null },
              blocker: {
                stage: "needs_approval",
                reasons: ["low_fit", "reworded_resume"],
                retryAt: null,
              },
            },
            items: [],
            postingUrl,
          });
        default:
          return new Response(null, { status: 404 });
      }
    }),
  );
  const html = renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id }) }));
  expect(html).toContain("Why this didn&#x27;t send on its own");
  expect(html).toContain("Its match score is below your auto-send rule.");
  expect(html).toContain("Claude reworded your resume for this job.");
  expect(html).toContain('href="/settings/send-for-me"');
  expect(html).toContain("Open for review");
});

it("shows all six required choices before the link to apply by hand", async () => {
  const questions = Array.from({ length: 6 }, (_, i) => ({
    fieldName: `question_${i}`,
    question: `Join team ${i}?`,
    options: ["Yes", "No"],
    waiting: false,
    maxLength: null,
  }));
  const html = await page(
    "queued",
    { step: "needs_you", needs: { no_choice_answer: 6 } },
    [],
    undefined,
    [],
    questions,
  );
  expect(html.match(/<select/g)).toHaveLength(6);
  expect(html.match(/Save and use this answer/g)).toHaveLength(6);
  for (const q of questions) expect(html).toContain(q.question);
  expect(html.indexOf("Join team 5?")).toBeLessThan(
    html.indexOf("Or apply on the job site yourself"),
  );
});

it("replaces a stale question count with a pickup check after the last save", async () => {
  const html = await page(
    "queued",
    { step: "needs_you", needs: { no_choice_answer: 1 } },
    [],
    undefined,
    [],
    [],
    postingUrl,
    [
      {
        answerId: id,
        fieldName: "question_1",
        canonicalId: "field-0123456789abcdef",
        question: "Choose a team",
        text: "Platform",
      },
    ],
  );
  expect(html).toContain("Your answers are saved.");
  expect(html).not.toContain("answer 1 question");
  expect(html).not.toContain("I applied");
  expect(html).toContain("Try again now");
});
