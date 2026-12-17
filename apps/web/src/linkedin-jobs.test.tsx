import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import JobPage from "../app/jobs/[id]/page";
import { JobListItem } from "../app/jobs/job-list-item";
import { JobsFound } from "../app/jobs/jobs-found";
import { JobsBody, jobRow, scoreHelp } from "./jobs";

const query = vi.hoisted(() => vi.fn<() => URLSearchParams | null>(() => null));
vi.mock("next/navigation", () => ({
  useSearchParams: query,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
afterEach(() => vi.unstubAllGlobals());

const posting = {
  alert: { postingId: "1001", seen: "2026-12-15T12:00:00Z" },
  title: "Sales manager",
  company: "Globex",
  location: "Boston",
  rank: 1,
  ageHours: 1,
  fit: null,
  remote: null,
  url: null,
  application: null,
};
const employer = {
  ...posting,
  alert: undefined,
  application: { id: "sample", open: true },
  title: "Account manager",
  rank: 2,
  id: "11111111-1111-4111-8111-111111111111",
  url: "https://jobs.example.com/opening/7",
  fit: { score: 92, band: "queue", reason: "ok", stretch: false },
};
const page = (jobs: unknown[]) =>
  JobsBody.parse({
    role: null,
    jobs,
    more: false,
    pagination: { page: 1, pages: 1, total: jobs.length },
  });
const render = (jobs: unknown[]) =>
  renderToStaticMarkup(
    <JobsFound path="/jobs?view=recent&page=1" block={null} initial={page(jobs)} />,
  );

it("previews the current URL over a cached Jobs page, hiding stale counts until the read finishes", () => {
  const mixed = [{ ...posting, url: "https://jobs.example.com/job/1001" }, employer];
  query.mockReturnValueOnce(new URLSearchParams("q=sales"));
  const html = render(mixed);
  expect(html).toContain('value="sales"');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain(posting.title);
  expect(html).not.toContain(employer.title);
  expect(html).not.toContain("2 jobs found");

  query.mockReturnValueOnce(new URLSearchParams("q=another"));
  const pending = render(mixed);
  expect(pending).toContain("Searching all jobs");
  expect(pending).not.toContain("No jobs match");
});

it.each(["fresh", "suggested", "older"])("renders LinkedIn jobs in the %s list", (view) => {
  const listing = {
    ...posting,
    url: employer.url,
    ageHours: view === "older" ? 721 : 1,
    ...(view === "suggested"
      ? { id: employer.id, fit: { ...employer.fit, score: 70, band: "suggest" } }
      : {}),
  };
  const html = renderToStaticMarkup(
    <JobsFound path={`/jobs?view=${view}&page=1`} block={null} initial={page([listing])} />,
  );
  expect(html).toContain("Browse jobs");
  expect(html).toContain(listing.title);
  expect(html).toContain(listing.company);
});

it("renders alerts with scored matches in one Jobs list and one count", () => {
  const html = render([{ ...posting, url: "https://jobs.example.com/job/1001" }, employer]);
  expect(html).toContain("Browse jobs");
  expect(html.match(/class="job-list"/g)).toHaveLength(1);
  expect(html).toContain("2 jobs");
  expect(html).toContain("Received 1 hour ago");
  expect(html).not.toContain("Add company link");
  expect(html).toContain("92");
  expect(html).not.toContain("linkedin.com");
});
it("never treats an email or pasted URL as a scored or queueable job", () => {
  const html = render([{ ...posting, url: employer.url }]);
  expect(html).toContain("Open posting");
  expect(html).toContain(employer.url);
  expect(html).not.toContain("Not scored yet");
  // NS-484: Check now no longer looks a posting up, so the row never promises it will.
  expect(html).not.toContain("Check now");
  expect(html).toContain('<span class="job-linkedin">From an alert</span>');
  expect(html).toContain("A score needs the job description");
  expect(html).toContain("Save this job in the extension");
  expect(html).not.toContain("See the job");
  expect(html).not.toContain("Prepare an application");
  const [row] = page([posting]).jobs;
  expect(row && jobRow(row)).toMatchObject({ page: null, queueId: null });
  expect(scoreHelp(page([posting]).jobs, "resume")).toBeNull();
  expect(() =>
    page([{ ...posting, alert: { ...posting.alert, postingId: "123?tracking=1" } }]),
  ).toThrow();
});

it("limits a link-only row to a progress message and its posting while checking LinkedIn", () => {
  const [job] = page([{ ...posting, url: employer.url, fit: employer.fit }]).jobs;
  if (!job) throw new Error("missing alert");
  const html = renderToStaticMarkup(<JobListItem job={job} block={null} checkingDetails />);
  expect(html).toContain("Checking for the job description");
  expect(html).not.toContain("Save this job in the extension");
  expect(html).toContain("Open posting");
  expect(html).not.toMatch(/Prepare an application|See the job|grade-ring|Not scored yet/);
});

const ready = {
  ...employer,
  application: null,
  remote: "hybrid",
  firstSeenOnly: true,
  why: {
    title: "exact",
    levelMismatch: false,
    pay: "unknown",
    place: "ok",
    mustHave: { matched: 2, total: 3 },
    missing: ["Planning"],
    dealbreaker: false,
  },
};

it.each(["regular", "alert", "saved"])(
  "keeps the same evidence, grade, job details and preparation controls for a ready %s job",
  (kind) => {
    const html = render([
      {
        ...ready,
        ...(kind === "saved" ? { saved: true, state: "ready" } : {}),
        ...(kind === "alert" ? { alert: posting.alert } : {}),
      },
    ]);
    expect(html).toContain(`href="/jobs/${ready.id}"`);
    expect(html.split(`href="/jobs/${ready.id}"`)).toHaveLength(2);
    expect(html.includes('class="job-saved"')).toBe(kind === "saved");
    expect(html.includes('class="job-linkedin"')).toBe(kind === "alert");
    expect(html).toContain("Prepare an application");
    expect(html).toContain("Why this match");
    expect(html).toContain("2 of 3 backed by your experience");
    expect(html).toContain("Fit 92 on what Northstar could check, 1 unknown");
    expect(html).toContain("Boston · Hybrid");
    expect(html).toContain("First seen 1 hour ago");
    expect(html).toContain(ready.url);
    if (kind === "saved") {
      expect(html).toContain(`id="job-${ready.id}"`);
      expect(html).toContain("Remove saved job");
    }
  },
);

it("preserves existing application links and the draft form without offering preparation", () => {
  const initial = JobsBody.parse({
    ...page([
      { ...employer, alert: posting.alert },
      { ...ready, id: "draft", state: "draft", title: null, fit: null },
    ]),
    added: [],
  });
  const html = renderToStaticMarkup(
    <JobsFound path="/jobs?view=recent&page=1" block={null} initial={initial} />,
  );
  expect(html).toContain(`href="/pipeline/${employer.application.id}"`);
  expect(html).toContain("Add its title and company");
  expect(html).toContain("Remove draft");
  expect(html).not.toContain('class="job-saved"');
  expect(html).not.toContain("Prepare an application");
  expect(html).not.toContain("Why this match");
});

it("opens an imported job's full description, match evidence and preparation from its real ID", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    const route = new URL(url);
    if (route.pathname === "/jobs/detail" && route.searchParams.get("id") === ready.id)
      return Response.json({
        ...ready,
        state: "ready",
        pay: null,
        description: ["Plan projects with the team.", "Support <b>local</b> partners."],
      });
    return new Response(null, { status: 404 });
  });
  const html = renderToStaticMarkup(await JobPage({ params: Promise.resolve({ id: ready.id }) }));
  expect(html).toContain("Plan projects with the team.");
  expect(html).toContain("Support &lt;b&gt;local&lt;/b&gt; partners.");
  expect(html).toContain("Why this score");
  expect(html).toContain("2 of 3 backed by your experience");
  expect(html).toContain("Prepare an application");
  expect(html).toContain(ready.url);
});
it("keeps the real job page and employer URL on a matched alert", () => {
  const html = render([{ ...employer, alert: posting.alert }]);
  expect(html).toContain(`href="/jobs/${employer.id}"`);
  expect(html).toContain(employer.url);
  expect(html).not.toContain("Add company link");
});

it("keeps a captured draft's link without offering to edit an already linked alert", () => {
  const html = render([
    { ...posting, alert: { ...posting.alert, capturedDraft: true }, url: employer.url },
  ]);
  expect(html).toContain(employer.url);
  expect(html).not.toContain("Edit company link");
  expect(html).not.toContain("Prepare an application");
});

it("hides unresolved or LinkedIn-only alerts even from an older API", () => {
  const html = render([
    posting,
    { ...posting, url: "https://www.linkedin.com/jobs/view/123" },
    {
      ...posting,
      id: "saved",
      saved: true,
      state: "ready",
      url: "https://www.linkedin.com/jobs/view/123?tracking=private",
    },
    employer,
  ]);
  expect(html).not.toContain("Sales manager");
  expect(html).not.toContain("tracking=private");
  expect(html).not.toContain("Add company link");
  expect(html).toContain("1 job");
  expect(html).toContain("Account manager");
});

it("explains unresolved postings even when there are no ranked results", () => {
  const linkedin = {
    messages: 399,
    unique: 20,
    duplicates: 50,
    strong: 0,
    matched: 0,
    progress: {
      skipped: 6,
      unchecked: 8,
      details: 6,
      scoring: 0,
      examples: [{ postingId: "321", title: "Example role", company: "Example", checked: true }],
    },
  };
  const initial = JobsBody.parse({ ...page([]), linkedin });
  const html = renderToStaticMarkup(
    <JobsFound path="/jobs?view=recent" block={null} initial={initial} />,
  );
  expect(html).toContain("399 emails");
  expect(html).toContain("No company link yet · 14 postings");
  expect(html).toContain("8 without a company link");
  expect(html).toContain("shows its details once you open the posting and choose Save this job");
  expect(html).not.toMatch(/Chrome extension|Sign in to LinkedIn in Chrome/);
  expect(html).toContain("6 linked but missing full details");
  expect(html).toContain("https://www.linkedin.com/jobs/view/321/");
  expect(html).not.toContain("Jobs found for you");
});

it("shows saved provenance with a single grade, list and count, and no alert label without an alert", () => {
  const html = render([
    { ...ready, saved: true, linkedin: true, state: "ready", rank: 1 },
    { ...employer, id: "other" },
    { ...ready, saved: true, state: "closed", rank: 3, id: "closed" },
  ]);
  expect(html.match(/class="job-list"/g)).toHaveLength(1);
  expect(html).toContain("3 jobs found");
  expect(html).not.toContain("added-by-you");
  expect(html.match(/class="job-saved"/g)).toHaveLength(2);
  // NS-484: "From an alert" only on a job an alert email brought, never on one saved by hand.
  expect(html).not.toContain('class="job-linkedin"');
  expect(html.match(/class="grade-ring"/g)).toHaveLength(3);
  expect(html).not.toMatch(/>Strong match</i);
  expect(html).toContain("The job posting has closed");
  expect(html.match(/aria-label="Prepare an application:/g)).toHaveLength(1);
});

it("keeps a retry and visible results when the saved-job lookup fails", () => {
  const html = renderToStaticMarkup(
    <JobsFound
      path="/jobs?view=recent"
      block={null}
      initial={{ ...page([employer]), added: null }}
    />,
  );
  expect(html).toContain("Couldn’t load saved jobs.");
  expect(html).toContain("Try again");
  expect(html).toContain(employer.title);
  expect(html).not.toContain("No strong matches");
});
