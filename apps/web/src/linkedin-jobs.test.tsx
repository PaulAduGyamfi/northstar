import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { JobsFound } from "../app/jobs/jobs-found";
import { JobsBody, jobRow, scoreHelp } from "./jobs";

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

it("renders alerts with scored matches in one Jobs list and one count", () => {
  const html = render([{ ...posting, url: "https://jobs.example.com/job/1001" }, employer]);
  expect(html).toContain("Jobs found for you");
  expect(html.match(/class="job-list"/g)).toHaveLength(1);
  expect(html).toContain("2 jobs");
  expect(html).toContain("Received 1 hour ago");
  expect(html).not.toContain("Add company link");
  expect(html).toContain("92");
  expect(html).not.toContain("linkedin.com");
});
it("never treats an email or pasted URL as a scored or queueable job", () => {
  const html = render([{ ...posting, url: employer.url }]);
  expect(html).toContain("Open company posting");
  expect(html).toContain(employer.url);
  expect(html).toContain("Not scored yet");
  expect(html).not.toContain("Prepare an application");
  const [row] = page([posting]).jobs;
  expect(row && jobRow(row)).toMatchObject({ page: null, queueId: null });
  expect(scoreHelp(page([posting]).jobs, "resume")).toBeNull();
  expect(() =>
    page([{ ...posting, alert: { ...posting.alert, postingId: "123?tracking=1" } }]),
  ).toThrow();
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
    employer,
  ]);
  expect(html).not.toContain("Sales manager");
  expect(html).not.toContain("Add company link");
  expect(html).toContain("1 job");
  expect(html).toContain("Account manager");
});
