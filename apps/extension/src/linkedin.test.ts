import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyDestination } from "./capture.js";
import { readCompanyAction } from "./linkedin-posting.js";

const first = "https://www.linkedin.com/jobs/view/123/";
const employer = "https://jobs.example.com/en_US/careers/JobDetail?jobId=456&source=SN_LinkedIn";
const redirect = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(employer)}&amp;urlhash=test`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { runtime: { id: "test" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("company link reader", () => {
  it("retains job routes in employer fragments but removes ordinary anchors", () => {
    const base = "https://jobs.example.com/";
    for (const route of ["#/jobs/123", "#!/careers/23?source=other"]) {
      const wrapped = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(base + route)}`;
      expect(companyDestination([wrapped])).toBe(base + route);
    }
    expect(companyDestination([`${base}#tracking`])).toBe(base);
  });

  it("reads only visible company Apply links in the expected document", () => {
    vi.stubGlobal("location", new URL(first));
    vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] });
    const querySelectorAll = vi
      .fn()
      .mockReturnValueOnce([])
      .mockReturnValueOnce([
        { href: redirect, checkVisibility: () => true, closest: () => null },
        { href: "https://other.example.com", checkVisibility: () => false },
      ])
      .mockReturnValue([]);
    vi.stubGlobal("document", { querySelectorAll });
    expect(readCompanyAction(`${first}other`, "123")).toBe("stop");
    expect(readCompanyAction(first, "123")).toEqual({ hrefs: [redirect] });
    expect(querySelectorAll).toHaveBeenCalledWith(
      'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
    );
  });

  it("stops on sign-in, verification and rate limits", () => {
    vi.stubGlobal("location", new URL(first));
    const nav = { responseStatus: 429 };
    vi.stubGlobal("performance", { getEntriesByType: () => [nav] });
    expect(readCompanyAction(first, "123")).toBe("stop");
    nav.responseStatus = 410;
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    expect(readCompanyAction(first, "123")).toBe("missing");
    vi.stubGlobal("document", { querySelectorAll: () => [{ checkVisibility: () => true }] });
    expect(readCompanyAction(first, "123")).toBe("stop");
    nav.responseStatus = 200;
    expect(readCompanyAction(first, "123")).toBe("stop");
  });
});
