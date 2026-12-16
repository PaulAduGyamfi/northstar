import { afterEach, describe, expect, it, vi } from "vitest";
import { readCompanyAction } from "./linkedin-posting.js";

const url = "https://www.linkedin.com/jobs/view/42/";
const href = "https://jobs.example.com/engineer";

// A tiny DOM stand-in. No full-page text is available to this reader.
class Field {
  childNodes: unknown[];
  nextElementSibling?: Field;
  hidden = false;
  id?: string;
  href?: string;
  constructor(
    readonly tagName: string,
    ...children: (string | Field)[]
  ) {
    this.childNodes = children.map((c) =>
      typeof c === "string" ? { nodeType: 3, textContent: c } : c,
    );
  }
  matches(selector: string) {
    return selector.split(", ").includes(this.tagName.toLowerCase());
  }
  closest(selector: string) {
    return this.matches(selector) || (selector === "[data-job-id]" && this.id) ? this : null;
  }
  getAttribute(name: string) {
    if (name === "href") return this.href;
    if (name === "data-job-id") return this.id;
  }
  checkVisibility() {
    return !this.hidden;
  }
  contains() {
    return false;
  }
  querySelector() {
    return null;
  }
}

const link = Object.assign(new Field("A"), { href });

function inspect(fields: Record<string, Field[]>) {
  vi.stubGlobal("location", new URL(url));
  vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] });
  vi.stubGlobal("Node", { TEXT_NODE: 3 });
  vi.stubGlobal("HTMLElement", Field);
  vi.stubGlobal("document", {
    get body() {
      throw new Error("reading unrelated content");
    },
    querySelectorAll(selector: string) {
      if (selector.includes("Apply on company website")) return [link];
      return selector.split(", ").flatMap((name) => fields[name] ?? []);
    },
  });
  return readCompanyAction(url, "42");
}

afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn posting details", () => {
  it("preserves paragraphs and qualification bullets without hidden text, controls or unrelated cards", () => {
    const field = new Field(
      "DIV",
      new Field("H2", "About the job"),
      new Field("P", "  Build apps.  "),
      new Field("H3", "Qualifications"),
      new Field("UL", new Field("LI", "Design"), new Field("LI", new Field("P", "TypeScript"))),
      Object.assign(new Field("P", "Hidden"), { hidden: true }),
      new Field("FORM", "Private"),
      new Field("BUTTON", "See more"),
      new Field("ASIDE", "Similar jobs"),
    );
    expect(
      inspect({
        "#job-details": [field],
        ".job-details-jobs-unified-top-card__job-title": [new Field("H1", " Engineer ")],
        ".job-details-jobs-unified-top-card__company-name": [new Field("A", "Example")],
        ".job-details-jobs-unified-top-card__tertiary-description-container > span:first-child": [
          new Field("SPAN", "Dallas, TX · 2 days ago"),
        ],
      }),
    ).toEqual({
      hrefs: [href],
      details: {
        description: "Build apps.\nQualifications\n- Design\n- TypeScript",
        title: "Engineer",
        company: "Example",
        location: "Dallas, TX",
      },
    });
  });

  it("uses one safe description after an About the job heading with generated classes", () => {
    const heading = new Field("H2", "About the job");
    heading.nextElementSibling = new Field("DIV", "Hiring");
    expect(inspect({ h2: [heading] })).toEqual({
      hrefs: [href],
      details: { description: "Hiring" },
    });
    expect(inspect({ h2: [heading, heading] })).toEqual({ hrefs: [href] });
    heading.nextElementSibling = new Field("FORM", "Private");
    expect(inspect({ h2: [heading] })).toEqual({ hrefs: [href] });
  });

  it("caps public description text and omits ambiguous or overlong metadata", () => {
    expect(
      inspect({
        ".show-more-less-html__markup": [new Field("DIV", "x".repeat(16_001))],
        ".topcard__title": [new Field("H1", "x".repeat(301))],
        ".topcard__org-name-link": [new Field("SPAN", "One"), new Field("SPAN", "Two")],
        ".topcard__flavor--bullet": [new Field("SPAN", "x".repeat(301))],
      }),
    ).toEqual({ hrefs: [href], details: { description: "x".repeat(16_000) } });
  });

  it("skips a stale pane and never guesses between descriptions or uses page text", () => {
    const old = Object.assign(new Field("DIV", "Previous selection"), { id: "987" });
    expect(inspect({ "#job-details": [old] })).toBe("missing");
    expect(
      inspect({
        'h1 a[href*="/jobs/view/"]': [
          Object.assign(new Field("A"), { href: "/jobs/view/dev-99/" }),
        ],
      }),
    ).toBe("missing");
    const field = new Field("DIV", "Hiring");
    expect(inspect({ "#job-details": [field, old] })).toEqual({ hrefs: [href] });
    expect(inspect({})).toEqual({ hrefs: [href] });
  });
});

// Like the content script, present an inert fragment, never a LinkedIn tab.
const markup = "<p>Design websites.</p><ul><li>Design</li></ul><button>Control</button>";
function background(fields: Record<string, Field[]>, hasCompanyLink = true) {
  vi.stubGlobal("Node", { TEXT_NODE: 3 });
  vi.stubGlobal("HTMLElement", Field);
  const template = {
    innerHTML: "",
    get content() {
      expect(this.innerHTML).toBe(markup);
      return new Field(
        "DIV",
        new Field("P", "Design websites."),
        new Field("UL", new Field("LI", "Design")),
        new Field("BUTTON", "Control"),
      );
    },
  };
  const fragment = {
    ownerDocument: { createElement: () => template },
    querySelectorAll(selector: string) {
      if (selector.includes("Apply on company website")) return fields.apply ?? [];
      if (selector.includes("ld+json")) return fields.ld ?? [];
      return selector.split(", ").flatMap((name) => fields[name] ?? []);
    },
  };
  return readCompanyAction(fragment as unknown as DocumentFragment, "42", hasCompanyLink);
}

describe("previously linked postings in background checks", () => {
  it("reads the selected description without an Apply action only for an already linked job", () => {
    const fields = { "#job-details": [new Field("DIV", "Write specs.")] };
    expect(background(fields, false)).toEqual({ hrefs: [] });
    expect(background(fields)).toEqual({ hrefs: [], details: { description: "Write specs." } });
    expect(
      background({ ...fields, apply: [Object.assign(new Field("A"), { href, id: "87" })] }),
    ).toBe("missing");
    expect(
      background({ "#job-details": [Object.assign(new Field("DIV", "Stale"), { id: "999" })] }),
    ).toBe("missing");
  });

  const job = {
    "@type": "JobPosting",
    url,
    title: "  Designer  ",
    hiringOrganization: { name: "Example" },
    jobLocation: [{ address: { addressLocality: "Austin", addressRegion: "TX" } }],
    description: markup,
    unrelated: "Sensitive",
  };
  const script = (obj: unknown) =>
    Object.assign(new Field("SCRIPT"), { textContent: JSON.stringify(obj) });

  it("reads only one matching structured job, through an inert template, without using its URL as Apply", () => {
    const ld = [script({ "@graph": [{ "@type": "Organization" }, job] })];
    const details = {
      title: "Designer",
      company: "Example",
      location: "Austin, TX",
      description: "Design websites.\n- Design",
    };
    expect(background({ ld })).toEqual({ hrefs: [], details });
    expect(background({ ld }, false)).toEqual({ hrefs: [] });
    expect(background({ ld, apply: [link] }, false)).toEqual({ hrefs: [href], details });
    expect(background({ ld, "#job-details": [new Field("DIV", "From the page.")] })).toEqual({
      hrefs: [],
      details: { ...details, description: "From the page." },
    });
  });

  it("ignores stale, malformed and multi-job structured data", () => {
    for (const ld of [
      [script([job, job])],
      [script(job), script(job)],
      [script({ ...job, url: "/jobs/view/13/" })],
      [script({ ...job, "@id": "/jobs/view/13/" })],
      [script({ ...job, url: href })],
      [script({ ...job, url: `${url}?currentJobId=87` })],
      [script({ ...job, mainEntityOfPage: { "@id": "/jobs/view/13/" } })],
      [script({ ...job, "@type": "NewsArticle" })],
      [Object.assign(script(job), { textContent: "malformed" })],
    ])
      expect(background({ ld })).toEqual({ hrefs: [] });
  });
});
