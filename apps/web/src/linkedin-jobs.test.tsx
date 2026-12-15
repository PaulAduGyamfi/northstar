import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AlertListings, AlertPage, LinkedInAlerts } from "../app/jobs/linkedin-alerts";

const posting = {
  postingId: "1001",
  title: "Sales manager",
  company: "Globex",
  location: "Boston",
  closed: false,
  jobId: null,
  seen: "2026-12-15T12:00:00Z",
};
const page = { state: "connected", jobs: [posting], more: true };
const render = (x: unknown) =>
  renderToStaticMarkup(<AlertListings data={AlertPage.parse(x)} page={1} change={() => {}} />);

it("shows the import entry even with no coverage, including the way to resume a paused source", () => {
  expect(renderToStaticMarkup(<LinkedInAlerts coverage={undefined} />)).toContain(
    "LinkedIn alerts",
  );
  expect(render({ ...page, state: "connect", jobs: [] })).toContain("/settings/google");
  expect(render({ ...page, state: "feeds_paused", jobs: [] })).toContain("/health#pause-or-resume");
});
it("offers only canonical numeric links for unverified jobs and never a queue action", () => {
  const html = render(page);
  expect(html).toContain('href="https://www.linkedin.com/jobs/view/1001/"');
  expect(html).toContain("Alert received");
  expect(html).toContain("Next");
  expect(html).not.toContain("Prepare an application");
  expect(
    AlertPage.safeParse({ ...page, jobs: [{ ...posting, postingId: "123?tracking=1" }] }).success,
  ).toBe(false);
});
it("uses the employer match for open jobs and marks closed postings", () => {
  const jobId = "11111111-1111-4111-8111-111111111111";
  const html = render({ ...page, jobs: [{ ...posting, jobId }] });
  expect(html).toContain(`href="/jobs/${jobId}"`);
  expect(html).not.toContain("www.linkedin.com");
  expect(render({ ...page, jobs: [{ ...posting, jobId, closed: true }] })).toContain(
    "Posting closed",
  );
});

it("points connected users to Check now without implying Gmail has already been searched", () => {
  const html = render({ ...page, jobs: [] });
  expect(html).toContain("Check now");
  expect(html).toContain("Gmail");
  expect(html).toContain("30 days");
  expect(render({ ...page, state: "reads_paused", jobs: [] })).not.toContain("Check now");
});
