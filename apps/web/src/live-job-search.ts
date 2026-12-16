import { apiFetch } from "./client-fetch";
import { JobsBody, type JobsView, type JobView, jobSearch } from "./jobs";

export function jobPathParams(path: string) {
  return new URLSearchParams(path.split("?")[1]);
}

// Start from the canonical API path so role, sort, view and filters survive each edit.
export function liveQuery(path: string, q: string) {
  return jobSearch({
    ...Object.fromEntries(jobPathParams(path)),
    q,
    page: "1",
    focus: undefined,
  });
}

// A preview only. The API owns the order, total and matches beyond the loaded page.
export function previewJobs(jobs: JobView[], q: string, base?: JobView[]) {
  const term = q.trim().replace(/\s+/g, " ").toLowerCase();
  if (!term) return base ?? jobs;
  const matches = ({ title, company, location }: JobView) =>
    [title, company, location].some((text) => text?.toLowerCase().includes(term));
  const visible = jobs.filter(matches);
  // Backspacing must keep already visible matches from beyond the first page.
  return visible.length || !base ? visible : base.filter(matches);
}

// One reader per mounted list. A new query supersedes an older search or scan;
// progress updates for the same query share one follow-up read.
export function createJobReader(show: (path: string, page: JobsView) => void, fail: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | undefined;
  let again = false;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    pending?.abort();
    pending = undefined;
    again = false;
  }

  async function refresh(path: string) {
    if (timer !== undefined) return;
    if (pending) {
      again = true;
      return;
    }
    const request = new AbortController();
    pending = request;
    try {
      const res = await apiFetch(`/api${path}`, { cache: "no-store", signal: request.signal });
      if (!res.ok) throw new Error("ReadFailed");
      const body = await res.json();
      if (!request.signal.aborted) show(path, JobsBody.parse(body));
    } catch {
      if (!request.signal.aborted) fail();
    } finally {
      if (pending === request) {
        pending = undefined;
        if (again) {
          again = false;
          if (typeof document === "undefined" || !document.hidden) void refresh(path);
        }
      }
    }
  }

  function search(path: string, immediate = false) {
    cancel();
    if (immediate) void refresh(path);
    else {
      timer = setTimeout(() => {
        timer = undefined;
        void refresh(path);
      }, 120);
    }
  }

  return { search, refresh, cancel };
}
