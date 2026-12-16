import { afterEach, expect, it, vi } from "vitest";
import { JobsBody, jobSearch } from "./jobs";
import { createJobReader, liveQuery, previewJobs } from "./live-job-search";

const seed = jobSearch({
  role: "Engineering",
  view: "fresh",
  page: "8",
  source: "linkedin",
  score: "80",
  work: "remote",
  age: "7",
  sort: "fit",
});
const results = JobsBody.parse({
  role: null,
  more: false,
  pagination: { page: 1, pages: 1, total: 2 },
  jobs: [
    { id: "one", title: "Engineer", company: "Stripe", location: "Austin, TX" },
    { id: "two", title: "Strategy Manager", company: null, location: "Bronx, NY" },
  ].map((row, i) => ({
    ...row,
    rank: i + 1,
    remote: null,
    ageHours: 1,
    fit: null,
    url: null,
    application: null,
  })),
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("resets only the page when typing or clearing, preserving the rest of the view", () => {
  const query = liveQuery(seed.path, " C++ & C# ");
  expect(query.path).toEqual(
    seed.path.replace("page=8", "page=1").replace("&work=", "&q=C%2B%2B+%26+C%23&work="),
  );
  expect(liveQuery(query.path, "").path).toEqual(seed.path.replace("page=8", "page=1"));
  expect(liveQuery(seed.path, "x".repeat(120)).filters.q).toHaveLength(100);
});

it("immediately narrows received rows by title, company and location, keeping their identity", () => {
  const { jobs } = results;
  expect(previewJobs(jobs, "s")).toEqual(jobs);
  expect(previewJobs(jobs, "Stri")[0]).toBe(jobs[0]);
  expect(previewJobs(jobs, "strategy    ma")).toEqual([jobs[1]]);
  expect(previewJobs(jobs, "BRONX")).toEqual([jobs[1]]);
  expect(previewJobs(jobs, "not here")).toEqual([]);
  expect(previewJobs(jobs, "")).toBe(jobs);
});

it("coalesces typing, cancels stale reads and ignores late replies even when fetch ignores abort", async () => {
  vi.useFakeTimers();
  const old = Promise.withResolvers<Response>();
  const read = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json(results));
  vi.stubGlobal("fetch", read);
  const show = vi.fn();
  const fail = vi.fn();
  const reader = createJobReader(show, fail);
  reader.search("/jobs?q=s");
  await vi.advanceTimersByTimeAsync(30);
  reader.search("/jobs?q=st");
  await vi.advanceTimersByTimeAsync(160);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]?.[0]).toBe("/api/jobs?q=st");
  reader.search("/jobs?q=str");
  expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(160);
  old.resolve(Response.json({ ...results, jobs: [] }));
  await vi.runAllTimersAsync();
  expect(show).toHaveBeenCalledExactlyOnceWith("/jobs?q=str", results);
  expect(fail).not.toHaveBeenCalled();
});

it("clears immediately, coalesces scan updates and drops work on unmount", async () => {
  vi.useFakeTimers();
  const read = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(results))
    .mockResolvedValueOnce(Response.json(results));
  vi.stubGlobal("fetch", read);
  const show = vi.fn();
  const reader = createJobReader(show, vi.fn());
  reader.search("/jobs?q=s");
  reader.search("/jobs", true);
  expect(read).toHaveBeenCalledTimes(1);
  reader.refresh("/jobs");
  reader.refresh("/jobs");
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenLastCalledWith("/jobs", results);
  reader.search("/jobs?q=x");
  reader.cancel();
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps matches from later pages on backspace and restores the base page on clear", () => {
  const [stripe, manager] = results.jobs;
  if (!stripe || !manager) throw new Error("Missing fixtures");
  expect(previewJobs([stripe], "Stri", [manager])).toEqual([stripe]);
  expect(previewJobs([stripe], "Strategy", [manager])).toEqual([manager]);
  expect(previewJobs([stripe], "", [manager])).toEqual([manager]);
});

it("retries the active query after an error and keeps scan events out of the typing delay", async () => {
  vi.useFakeTimers();
  const read = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(results));
  vi.stubGlobal("fetch", read);
  const show = vi.fn();
  const fail = vi.fn();
  const reader = createJobReader(show, fail);
  const path = "/jobs?q=s";
  reader.search(path);
  await reader.refresh(path);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(160);
  expect(fail).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
  await reader.refresh(path);
  expect(show).toHaveBeenCalledExactlyOnceWith(path, results);
  expect(read).toHaveBeenCalledTimes(2);
});

it("searches the entire view after opening a link to a particular saved job", () => {
  const search = liveQuery(jobSearch({ focus: "job-123" }).path, "editor");
  expect(search.path).toBe("/jobs?view=recent&page=1&q=editor");
});
