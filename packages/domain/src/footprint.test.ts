import { describe, expect, it } from "vitest";
import {
  FOOTPRINT_SITE_KEYS,
  FOOTPRINT_SITES,
  footprintLinkProblem,
  footprintRows,
} from "./footprint.js";

describe("the site list", () => {
  it("names every site once", () => {
    expect(new Set(FOOTPRINT_SITE_KEYS).size).toBe(FOOTPRINT_SITES.length);
  });

  it("puts LinkedIn, GitHub and your own website first", () => {
    expect(FOOTPRINT_SITE_KEYS.slice(0, 3)).toEqual(["linkedin", "github", "personal_site"]);
  });

  it("keeps site keys to lower-case words joined by underscores", () => {
    expect(FOOTPRINT_SITE_KEYS.filter((k) => !/^[a-z]+(_[a-z]+)*$/.test(k))).toEqual([]);
  });
});

describe("footprintRows", () => {
  it("lists every site in priority order, a site with nothing saved as missing", () => {
    const rows = footprintRows([
      { site: "github", status: "optimized", link: "https://github.com/example-dev" },
    ]);
    expect(rows.map((r) => r.site)).toEqual([...FOOTPRINT_SITE_KEYS]);
    expect(rows[0]).toEqual({
      site: "linkedin",
      status: "missing",
      link: null,
      setAndForget: false,
      priority: 1,
    });
    expect(rows[1]).toEqual({
      site: "github",
      status: "optimized",
      link: "https://github.com/example-dev",
      setAndForget: false,
      priority: 2,
    });
  });

  it("marks the sites you set up once and leave alone", () => {
    const rows = footprintRows([]);
    expect(rows.find((r) => r.site === "wellfound")?.setAndForget).toBe(true);
    expect(rows.find((r) => r.site === "blog")?.setAndForget).toBe(false);
  });
});

describe("footprintLinkProblem", () => {
  it("takes a missing site with no link", () => {
    expect(footprintLinkProblem("github", "missing", null)).toBe(null);
  });

  it("refuses a link on a missing site", () => {
    expect(footprintLinkProblem("github", "missing", "https://github.com/x")).toBe(
      "link_not_wanted",
    );
  });

  it("asks for a link when the profile exists", () => {
    expect(footprintLinkProblem("github", "exists", null)).toBe("link_needed");
    expect(footprintLinkProblem("github", "exists", "  ")).toBe("link_needed");
  });

  it("takes an https link on the site's own host", () => {
    expect(footprintLinkProblem("github", "exists", "https://github.com/example-dev")).toBe(null);
  });

  it("takes a subdomain of the site's host", () => {
    expect(footprintLinkProblem("linkedin", "optimized", "https://www.linkedin.com/in/x")).toBe(
      null,
    );
    expect(footprintLinkProblem("blog", "exists", "https://example.hashnode.dev/post")).toBe(null);
  });

  it("refuses a plain http link", () => {
    expect(footprintLinkProblem("github", "exists", "http://github.com/x")).toBe("link_not_https");
  });

  it("refuses another site's host", () => {
    expect(footprintLinkProblem("github", "exists", "https://gitlab.com/x")).toBe("link_host");
  });

  it("refuses a look-alike host that only starts with the site's name", () => {
    expect(footprintLinkProblem("github", "exists", "https://github.com.example/x")).toBe(
      "link_host",
    );
    expect(footprintLinkProblem("github", "exists", "https://notgithub.com/x")).toBe("link_host");
  });

  it("refuses a link with a user name or a port", () => {
    expect(footprintLinkProblem("github", "exists", `https://someone${"@"}github.com/x`)).toBe(
      "link_host",
    );
    expect(footprintLinkProblem("github", "exists", "https://github.com:8443/x")).toBe("link_host");
  });

  it("takes any public host for your own website", () => {
    expect(footprintLinkProblem("personal_site", "exists", "https://dev.example.com")).toBe(null);
  });

  it("refuses an address or a local name even for your own website", () => {
    expect(footprintLinkProblem("personal_site", "exists", "https://127.0.0.1")).toBe("link_host");
    expect(footprintLinkProblem("personal_site", "exists", "https://localhost")).toBe("link_host");
  });

  it("refuses a link with a control character or a space", () => {
    expect(footprintLinkProblem("github", "exists", "https://github.com/a\u0007b")).toBe(
      "link_not_https",
    );
    expect(footprintLinkProblem("github", "exists", "https://github.com/a b")).toBe(
      "link_not_https",
    );
  });

  it("refuses a link over 500 characters", () => {
    const long = `https://github.com/${"a".repeat(500)}`;
    expect(footprintLinkProblem("github", "exists", long)).toBe("link_too_long");
  });
});
