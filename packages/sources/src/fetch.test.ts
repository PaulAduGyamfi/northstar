import { describe, expect, it, vi } from "vitest";
import {
  canonicalUrl,
  DNS_TIMEOUT_MS,
  FetchRefused,
  isPermanentRefusal,
  isPublicAddress,
  safeFetch,
} from "./fetch.js";

// A fake DNS and web: every host and page here is invented (the repo is public).
const DNS: Record<string, string[]> = {
  "jobs.example.com": ["93.184.216.34"],
  "careers.example.com": ["93.184.216.35"],
  "internal.example.com": ["10.0.0.5"],
  "mixed.example.com": ["93.184.216.36", "127.0.0.1"],
};
type Page = { status: number; body?: string; location?: string; contentLength?: string };

function web(pages: Record<string, Page>) {
  const asked: string[] = [];
  const deps = {
    resolve: async (host: string) => {
      const addrs = DNS[host];
      if (!addrs) throw new Error("ENOTFOUND");
      return addrs;
    },
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      asked.push(url);
      const p = pages[url];
      if (!p) return new Response("not found", { status: 404 });
      const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
      if (p.location) headers.set("location", p.location);
      if (p.contentLength) headers.set("content-length", p.contentLength);
      return new Response(p.body ?? "", { status: p.status, headers });
    }) as typeof fetch,
  };
  return { deps, asked };
}

describe("safeFetch", () => {
  it("returns the page body, status and final URL", async () => {
    const { deps } = web({ "https://jobs.example.com/1": { status: 200, body: "<h1>Job</h1>" } });
    expect(await safeFetch(deps, "https://jobs.example.com/1")).toEqual({
      url: "https://jobs.example.com/1",
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<h1>Job</h1>",
      redirects: 0,
    });
  });

  it("refuses plain http", async () => {
    const { deps, asked } = web({});
    await expect(safeFetch(deps, "http://jobs.example.com/1")).rejects.toThrow(
      new FetchRefused("only https links are fetched", "not_https"),
    );
    expect(asked).toEqual([]);
  });

  it("refuses a host that resolves to a private address, before any request", async () => {
    const { deps, asked } = web({});
    await expect(safeFetch(deps, "https://internal.example.com/")).rejects.toThrow(
      new FetchRefused(
        "internal.example.com resolves to a private or local address",
        "private_address",
      ),
    );
    expect(asked).toEqual([]);
  });

  it("refuses a host with any private address among its answers", async () => {
    const { deps } = web({});
    await expect(safeFetch(deps, "https://mixed.example.com/")).rejects.toThrow(FetchRefused);
  });

  it("refuses an IP literal in the URL", async () => {
    const { deps } = web({});
    await expect(safeFetch(deps, "https://127.0.0.1/")).rejects.toThrow(
      new FetchRefused("links to an IP address are not fetched", "ip_literal"),
    );
    await expect(safeFetch(deps, "https://[::1]/")).rejects.toThrow(FetchRefused);
  });

  it("follows a redirect and checks the new host too", async () => {
    const { deps, asked } = web({
      "https://jobs.example.com/a": { status: 302, location: "https://careers.example.com/b" },
      "https://careers.example.com/b": { status: 200, body: "ok" },
      "https://jobs.example.com/evil": {
        status: 301,
        location: "https://internal.example.com/admin",
      },
    });
    expect((await safeFetch(deps, "https://jobs.example.com/a")).url).toBe(
      "https://careers.example.com/b",
    );
    await expect(safeFetch(deps, "https://jobs.example.com/evil")).rejects.toThrow(
      new FetchRefused(
        "internal.example.com resolves to a private or local address",
        "private_address",
      ),
    );
    expect(asked).not.toContain("https://internal.example.com/admin");
  });

  it("refuses a redirect that lands on a prohibited site, without requesting it", async () => {
    const { deps, asked } = web({
      "https://jobs.example.com/short": {
        status: 302,
        location: "https://www.linkedin.com/jobs/view/1",
      },
    });
    await expect(safeFetch(deps, "https://jobs.example.com/short")).rejects.toThrow(
      new FetchRefused("www.linkedin.com doesn't allow automated reading", "prohibited"),
    );
    expect(asked).toEqual(["https://jobs.example.com/short"]);
  });

  it("refuses a link with a user name or password in it", async () => {
    const { deps, asked } = web({});
    // The host is plain example.com: the personal-data check reads user@host as an address.
    await expect(safeFetch(deps, "https://user:secret@example.com/1")).rejects.toThrow(
      new FetchRefused("links with a user name or password are not fetched", "credentials"),
    );
    expect(asked).toEqual([]);
  });

  it("stops after 5 redirects", async () => {
    const pages: Record<string, Page> = {};
    for (let i = 0; i < 7; i++) {
      pages[`https://jobs.example.com/${i}`] = { status: 302, location: `/${i + 1}` };
    }
    await expect(safeFetch(web(pages).deps, "https://jobs.example.com/0")).rejects.toThrow(
      new FetchRefused("more than 5 redirects", "too_many_redirects"),
    );
  });

  it("refuses a body over 2 MB, by header or by actual size", async () => {
    const big = "x".repeat(2 * 1024 * 1024 + 1);
    const { deps } = web({
      "https://jobs.example.com/declared": { status: 200, contentLength: String(3 * 1024 * 1024) },
      "https://jobs.example.com/actual": { status: 200, body: big },
    });
    await expect(safeFetch(deps, "https://jobs.example.com/declared")).rejects.toThrow(
      new FetchRefused("the page is larger than 2 MB", "too_large"),
    );
    await expect(safeFetch(deps, "https://jobs.example.com/actual")).rejects.toThrow(
      new FetchRefused("the page is larger than 2 MB", "too_large"),
    );
  });

  it("returns a non-200 status for the caller to report", async () => {
    const { deps } = web({});
    expect((await safeFetch(deps, "https://jobs.example.com/missing")).status).toBe(404);
  });

  // NS-260: Workday's public job listing is a POST with a JSON search.
  it("sends a JSON body as a POST with a JSON content type", async () => {
    let seen: RequestInit | undefined;
    const { deps } = web({ "https://jobs.example.com/search": { status: 200, body: "{}" } });
    const inner = deps.fetch;
    deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen = init;
      return inner(input, init);
    }) as typeof fetch;
    await safeFetch(deps, "https://jobs.example.com/search", { json: { limit: 20 } });
    expect([seen?.method, new Headers(seen?.headers).get("content-type"), seen?.body]).toEqual([
      "POST",
      "application/json",
      '{"limit":20}',
    ]);
  });

  it("a POST never follows a redirect: the 3xx comes back as the status", async () => {
    const { deps, asked } = web({
      "https://jobs.example.com/search": { status: 307, location: "https://careers.example.com/b" },
      "https://careers.example.com/b": { status: 200, body: "{}" },
    });
    const r = await safeFetch(deps, "https://jobs.example.com/search", { json: {} });
    expect([r.status, asked]).toEqual([307, ["https://jobs.example.com/search"]]);
  });
});

describe("isPublicAddress", () => {
  it("rejects loopback, private, link-local, CGNAT, unique-local and mapped addresses", () => {
    for (const a of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
    ]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
  });

  it("rejects the IPv6 forms that carry an IPv4 address: NAT64, 6to4, Teredo, IPv4-compatible", () => {
    for (const a of [
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::1",
      "2002:7f00:1::",
      "2001::1",
      "::7f00:1",
      "fec0::1",
      "100::1",
    ]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
  });

  it("accepts ordinary public addresses", () => {
    for (const a of ["93.184.216.34", "172.32.0.1", "2606:2800:220:1::1"]) {
      expect(isPublicAddress(a), a).toBe(true);
    }
  });
});

describe("canonicalUrl", () => {
  it("drops tracking parameters, the fragment and a trailing slash, and lowercases the host", () => {
    expect(
      canonicalUrl(
        "https://Jobs.Example.com/globex/jobs/1/?gh_src=abc&utm_source=x&lever-source=y#apply",
      ),
    ).toBe("https://jobs.example.com/globex/jobs/1");
  });

  it("keeps parameters that identify the posting", () => {
    expect(canonicalUrl("https://jobs.example.com/view?gh_jid=123&utm_medium=email")).toBe(
      "https://jobs.example.com/view?gh_jid=123",
    );
  });
});

describe("safeFetch's host lookup (NS-176, RES-005)", () => {
  it("gives up on a resolver that never answers after DNS_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    try {
      const stuck = safeFetch(
        {
          resolve: () => new Promise<string[]>(() => {}),
          fetch: (async () => new Response("never")) as typeof fetch,
        },
        "https://jobs.example.com/1",
      );
      const result = expect(stuck).rejects.toThrow("jobs.example.com can't be found");
      await vi.advanceTimersByTimeAsync(DNS_TIMEOUT_MS);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("safeFetch's refusal codes (NS-357)", () => {
  const codeOf = async (deps: ReturnType<typeof web>["deps"], url: string) => {
    try {
      await safeFetch(deps, url);
    } catch (error) {
      return error instanceof FetchRefused ? error.code : "other";
    }
    return "fetched";
  };

  it("names why each link was refused", async () => {
    const pages: Record<string, Page> = {
      "https://jobs.example.com/big": { status: 200, contentLength: String(3 * 1024 * 1024) },
    };
    for (let i = 0; i < 7; i++) {
      pages[`https://jobs.example.com/${i}`] = { status: 302, location: `/${i + 1}` };
    }
    const { deps } = web(pages);
    expect(await codeOf(deps, "not a link")).toBe("invalid_link");
    expect(await codeOf(deps, "http://jobs.example.com/1")).toBe("not_https");
    expect(await codeOf(deps, "https://www.linkedin.com/jobs/view/1")).toBe("prohibited");
    expect(await codeOf(deps, "https://user:secret@jobs.example.com/1")).toBe("credentials");
    expect(await codeOf(deps, "https://127.0.0.1/1")).toBe("ip_literal");
    expect(await codeOf(deps, "https://nowhere.example.com/1")).toBe("not_found");
    expect(await codeOf(deps, "https://internal.example.com/1")).toBe("private_address");
    expect(await codeOf(deps, "https://jobs.example.com/big")).toBe("too_large");
    expect(await codeOf(deps, "https://jobs.example.com/0")).toBe("too_many_redirects");
  });

  it("counts a refusal as permanent unless the host's lookup may change", () => {
    expect(isPermanentRefusal(new FetchRefused("x", "too_large"))).toBe(true);
    expect(isPermanentRefusal(new FetchRefused("x", "too_many_redirects"))).toBe(true);
    expect(isPermanentRefusal(new FetchRefused("x", "not_https"))).toBe(true);
    expect(isPermanentRefusal(new FetchRefused("x", "not_found"))).toBe(false);
    expect(isPermanentRefusal(new FetchRefused("x", "private_address"))).toBe(false);
    expect(isPermanentRefusal(new Error("too_large"))).toBe(false);
    expect(isPermanentRefusal(null)).toBe(false);
  });
});
