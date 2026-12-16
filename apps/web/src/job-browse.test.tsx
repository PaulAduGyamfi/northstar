import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { JobControls, JobPages, middlePages } from "../app/jobs/job-browse";
import { jobSearch } from "./jobs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

it("uses the same search across page links and live refreshes, resetting only the page when sorting", () => {
  const search = jobSearch({
    q: "  New York & NJ ",
    role: "Design",
    source: "linkedin",
    work: "hybrid",
    age: "7",
    score: "80",
    sort: "fit",
    page: "16",
  });
  const active = "role=Design&source=linkedin&q=New+York+%26+NJ&work=hybrid&score=80&age=7";
  expect(search.path).toBe(`/jobs?view=recent&page=16&${active}&sort=fit`);
  expect(search.href({ page: 31 })).toBe(`/jobs?${active}&sort=fit&page=31`);
  expect(search.href({ sort: "newest" })).toBe(`/jobs?${active}&sort=newest`);
  expect(search.href({ filters: {} })).toBe("/jobs?role=Design&sort=fit");
});

it("drops unsupported filters and keeps old direct and fresh bookmarks working", () => {
  const alerts = jobSearch({ source: "linkedin", age: "1", score: "unscored", work: "onsite" });
  expect(alerts.href({ view: "older" })).toBe(
    "/jobs?source=linkedin&work=onsite&score=unscored&view=older",
  );
  expect(alerts.href({ view: "suggested" })).toBe(
    "/jobs?source=linkedin&work=onsite&age=1&view=suggested",
  );
  const direct = jobSearch({ fresh: "true", direct: "true", sort: "company" });
  expect(direct.href({ page: 4 })).toBe("/jobs?direct=true&sort=company&fresh=true&page=4");
  expect(direct.filters.source).toBe("direct");
  expect(jobSearch({ q: "x".repeat(200) }).filters.q).toHaveLength(100);
  expect(
    jobSearch({
      age: "3",
      score: "72",
      sort: "constructor",
      q: ["a", "b"],
      work: "any",
      page: "-3",
    }).path,
  ).toBe("/jobs?view=recent&page=1");
});

it("keeps the current page and both ends reachable in compact and full layouts", () => {
  for (let pages = 2; pages <= 31; pages++) {
    for (let current = 1; current <= pages; current++) {
      const full = [1, ...middlePages(current, pages, 7), pages];
      const compact = [1, ...middlePages(current, pages, 5), pages];
      for (const visible of [full, compact]) {
        expect(visible).toContain(current);
        expect(visible).toEqual([...new Set(visible)].sort((a, b) => a - b));
      }
      expect(full.length).toBeLessThanOrEqual(7);
      expect(compact.length).toBeLessThanOrEqual(5);
      expect(full).toEqual(expect.arrayContaining(compact));
    }
  }
  expect(middlePages(50000, 99999, 7)).toEqual([49999, 50000, 50001]);
});

it("offers a bounded jump field, range and labeled links only for multiple pages", () => {
  const { href } = jobSearch({ sort: "newest" });
  const render = (page: number, pages: number) =>
    renderToStaticMarkup(
      <JobPages pagination={{ page, pages, total: 763 }} first={376} last={400} href={href} />,
    );
  expect(render(1, 1)).toBe("");
  expect(render(1, 0)).toBe("");
  const middle = render(16, 31);
  expect(middle).toContain("376–400");
  expect(middle.match(/aria-current="page"/g)).toHaveLength(1);
  expect(middle).toContain('aria-label="Go to page"');
  expect(middle).toContain('min="1"');
  expect(middle).toContain('max="31"');
  expect(middle).toContain('href="/jobs?sort=newest#matched-jobs"');
  expect(middle).toContain('href="/jobs?sort=newest&amp;page=31#matched-jobs"');
  expect(render(1, 31)).not.toContain('rel="prev"');
  expect(render(31, 31)).not.toContain('rel="next"');
});

it("shows how to remove a source filter without losing other choices", () => {
  const search = jobSearch({ direct: "true", work: "remote", page: "5", sort: "fit" });
  const html = renderToStaticMarkup(<JobControls search={search} />);
  expect(html).toContain('aria-label="Remove Employer boards only filter"');
  expect(html).toContain('href="/jobs?work=remote&amp;sort=fit#matched-jobs"');
  expect(html).toContain('href="/jobs?sort=fit#matched-jobs"');
  expect(html).toContain("Jobs also seen in feeds or LinkedIn alerts are excluded.");
});

it("keeps direct results graded and leaves unscored available for alerts", () => {
  const direct = jobSearch({ direct: "true", score: "unscored" });
  const alerts = jobSearch({ source: "linkedin", score: "unscored" });
  expect(direct.filters.score).toBe("");
  expect(direct.path).toBe("/jobs?view=recent&page=1&direct=true");
  expect(alerts.filters.score).toBe("unscored");
  expect(renderToStaticMarkup(<JobControls search={direct} />)).not.toContain("Unscored");
  expect(renderToStaticMarkup(<JobControls search={alerts} />)).toContain("Unscored");
});

it("keeps saved jobs searchable across pages and exposes the selected filter", () => {
  const search = jobSearch({ source: "saved", q: "editor", sort: "fit", page: "2" });
  expect(search.path).toBe("/jobs?view=recent&page=2&source=saved&q=editor&sort=fit");
  expect(search.href({ page: 3 })).toBe("/jobs?source=saved&q=editor&sort=fit&page=3");
  const html = renderToStaticMarkup(<JobControls search={search} />);
  expect(html).toContain('aria-label="Remove Saved by you filter"');
  expect(html).toContain('href="/jobs?q=editor&amp;sort=fit#matched-jobs"');
});

it("resolves the page of a saved job once without locking further navigation", () => {
  const search = jobSearch({ focus: "job-21" });
  expect(search.path).toBe("/jobs?view=recent&page=1&focus=job-21");
  expect(search.href({ page: 5 })).toBe("/jobs?page=5");
  expect(search.href({ sort: "fit" })).toBe("/jobs?sort=fit");
  expect(jobSearch({ focus: "job&role=else" }).path).not.toContain("focus=");
  expect(jobSearch({ focus: "job-21", view: "older" }).path).not.toContain("focus=");
});
