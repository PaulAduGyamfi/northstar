import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CardDocument,
  type CardElement,
  cardsToSend,
  foundWords,
  LIST_TIMEOUT_MS,
  listErrorMessage,
  listMessage,
  listPageAllowed,
  listRequest,
  readJobCards,
} from "./cards.js";

// "Save every job on this page" (NS-329) on a synthetic list page: a stand-in DOM, invented
// companies and example.com links only. No browser and no real site's markup.

// A stand-in element: its text is its own text plus its children's, one line each; a hidden
// element (and everything inside it) has no boxes.
type Node = {
  tag: string;
  href?: string;
  text?: string;
  hidden?: boolean;
  companyApply?: boolean;
  disabled?: boolean;
  children?: Node[];
};

function build(node: Node, parent: CardElement | null, hiddenAbove: boolean): CardElement {
  const hidden = hiddenAbove || node.hidden === true;
  const el: CardElement & { kids: CardElement[]; tag: string } = {
    tag: node.tag,
    ...(node.href !== undefined ? { href: node.href } : {}),
    getAttribute: (name: string) => {
      if (name === "aria-label" && node.companyApply) return "Apply on company website";
      if (name === "aria-disabled" && node.disabled) return "true";
      return null;
    },
    parentElement: parent,
    kids: [],
    get innerText(): string {
      if (hidden) return "";
      // biome-ignore lint/performance/useDomNodeTextContent: a stand-in for the page's innerText.
      return [node.text ?? "", ...this.kids.map((k) => k.innerText)]
        .filter((t) => t !== "")
        .join("\n");
    },
    checkVisibility: () => !hidden,
    querySelectorAll: () => anchorsUnder(el),
  };
  el.kids = (node.children ?? []).map((c) => build(c, el, hidden));
  return el;
}

type Built = CardElement & { kids: Built[]; tag: string };
function anchorsUnder(el: CardElement): CardElement[] {
  const out: CardElement[] = [];
  for (const k of (el as Built).kids) {
    if ((k as Built).tag === "a") out.push(k);
    out.push(...anchorsUnder(k));
  }
  return out;
}

function page(...children: Node[]): CardDocument {
  const body = build({ tag: "body", children }, null, false);
  return { body, querySelectorAll: () => anchorsUnder(body) };
}

const BASE = "https://list.example.com/jobs?q=engineer";

// One job card as list sites tend to draw one: the title link, the company, the place, and an
// apply link to the same job.
const jobCard = (href: string, title: string, company: string): Node => ({
  tag: "div",
  children: [
    { tag: "a", href, text: title },
    { tag: "span", text: company },
    { tag: "span", text: "Remote · Full time" },
    { tag: "a", href, text: "Apply" },
  ],
});

const LIST = page(
  {
    tag: "nav",
    children: [
      { tag: "a", href: "/jobs", text: "Jobs" },
      { tag: "a", href: "/about", text: "About" },
    ],
  },
  {
    tag: "main",
    children: [
      jobCard("/jobs/info/aaa111", "Backend Engineer", "Globex"),
      jobCard(
        "https://boards.greenhouse.io/initech/jobs/202#apply",
        "Platform Engineer",
        "Initech",
      ),
      jobCard("/jobs/info/ccc333", "Data Engineer", "Hooli"),
      { tag: "div", hidden: true, children: [jobCard("/jobs/info/hidden", "Hidden", "Nobody")] },
    ],
  },
);

describe("readJobCards", () => {
  it("takes each visible job card's link, title and text from a list page", () => {
    expect(readJobCards(LIST, BASE)).toEqual([
      {
        url: "https://list.example.com/jobs/info/aaa111",
        title: "Backend Engineer",
        text: "Backend Engineer\nGlobex\nRemote · Full time\nApply",
      },
      {
        url: "https://boards.greenhouse.io/initech/jobs/202",
        title: "Platform Engineer",
        text: "Platform Engineer\nInitech\nRemote · Full time\nApply",
      },
      {
        url: "https://list.example.com/jobs/info/ccc333",
        title: "Data Engineer",
        text: "Data Engineer\nHooli\nRemote · Full time\nApply",
      },
    ]);
  });

  it("sends each job’s own external Apply link on a supported list without exposing a wrapper", () => {
    const first = "https://jobs.example.com/careers/JobDetail?jobId=456";
    const second = "https://boards.greenhouse.io/example/jobs/789";
    const wrapper = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(first)}&mt=tracking`;
    const card = (id: string, href: string): Node => ({
      tag: "article",
      children: [
        { tag: "a", href: `/jobs/info/${id}`, text: `Role ${id}` },
        { tag: "a", href, companyApply: true, text: "Apply" },
        { tag: "a", href: first, companyApply: true, hidden: true },
        { tag: "a", href: second, companyApply: true, disabled: true },
      ],
    });
    const doc = page({
      tag: "main",
      children: [
        card("1", wrapper),
        card("2", second),
        jobCard("/jobs/info/3", "Role 3", "Globex"),
      ],
    });
    expect(cardsToSend(readJobCards(doc, BASE)).map(({ title, url }) => [title, url])).toEqual([
      ["Role 1", first],
      ["Role 2", second],
      ["Role 3", "https://list.example.com/jobs/info/3"],
    ]);
  });

  it("keeps one card when the Apply action comes before a title with the same address", () => {
    const href = "https://jobs.example.com/jobs/1";
    const doc = page({
      tag: "article",
      children: [
        { tag: "a", href, text: "Apply", companyApply: true },
        { tag: "a", href, text: "Role" },
      ],
    });
    expect(cardsToSend(readJobCards(doc, BASE))).toEqual([
      { url: href, title: "Role", text: "Apply\nRole" },
    ]);
  });

  it("keeps the listing address if its company actions disagree", () => {
    const doc = page({
      tag: "article",
      children: [
        { tag: "a", href: "/jobs/info/1", text: "Role" },
        { tag: "a", href: "https://jobs.example.com/jobs/1", text: "Apply", companyApply: true },
        { tag: "a", href: "https://jobs.example.com/jobs/2", text: "Apply", companyApply: true },
      ],
    });
    expect(cardsToSend(readJobCards(doc, BASE)).map(({ url }) => url)).toEqual([
      "https://list.example.com/jobs/info/1",
    ]);
  });

  it("skips a menu's Jobs link, other pages and hidden cards", () => {
    const urls = readJobCards(LIST, BASE).map((c) => c.url);
    expect(urls).not.toContain("https://list.example.com/jobs");
    expect(urls).not.toContain("https://list.example.com/about");
    expect(urls).not.toContain("https://list.example.com/jobs/info/hidden");
  });

  it("skips a job site's link to a company's whole board", () => {
    const doc = page(jobCard("https://jobs.lever.co/initech", "All jobs at Initech", "Initech"));
    expect(readJobCards(doc, BASE)).toEqual([]);
  });

  it("never takes a link that isn't an https link", () => {
    const doc = page(
      jobCard("http://list.example.com/jobs/info/plain", "Plain", "Nobody"),
      jobCard("javascript:alert(1)", "Trap", "Nobody"),
      jobCard("mailto:jobs@example.com", "Mail", "Nobody"),
    );
    expect(readJobCards(doc, BASE)).toEqual([]);
  });

  it("stops at 50 jobs", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      jobCard(`/jobs/info/${i}`, `Role ${i}`, "Example Co"),
    );
    const cards = readJobCards(page({ tag: "main", children: many }), BASE);
    expect(cards).toHaveLength(50);
    expect(cards[49]?.title).toBe("Role 49");
  });

  it("keeps a card's text to 1,000 characters", () => {
    const long = page({
      tag: "div",
      children: [{ tag: "a", href: "/jobs/info/long", text: "x".repeat(1_500) }],
    });
    const [card] = readJobCards(long, BASE);
    expect(card?.text.length).toBe(1_000);
    expect(card?.title.length).toBe(300);
  });

  it("reads no further than 2,000 links on a huge page", () => {
    const filler = Array.from({ length: 2_000 }, (_, i) => ({
      tag: "a",
      href: `/about/${i}`,
      text: "More",
    }));
    const doc = page(...filler, jobCard("/jobs/info/late", "Late", "Example Co"));
    expect(readJobCards(doc, BASE)).toEqual([]);
  });

  it("climbs from a link with no card text only once, however often it appears", () => {
    const empty: Node = { tag: "a", href: "/jobs/info/empty", text: "" };
    const doc = page({ tag: "main", children: Array.from({ length: 100 }, () => empty) });
    // Count how often the reader looks for job links inside the list's container.
    const main = (doc.body as Built).kids[0] as Built;
    const look = main.querySelectorAll.bind(main);
    let reads = 0;
    Object.assign(main, {
      querySelectorAll: (sel: string) => {
        reads++;
        return look(sel);
      },
    });
    expect(readJobCards(doc, BASE)).toEqual([]);
    expect(reads).toBe(1);
  });
});

describe("listPageAllowed", () => {
  it("never reads a list on LinkedIn, Indeed or Glassdoor", () => {
    expect(
      [
        "https://www.linkedin.com/jobs/search?q=engineer",
        "https://uk.indeed.com/jobs?q=engineer",
        "https://www.glassdoor.co.uk/Job/index.htm",
        "https://www.linkedin.com./jobs",
      ].map(listPageAllowed),
    ).toEqual([false, false, false, false]);
  });

  it("reads a list on any other site", () => {
    expect(listPageAllowed("https://list.example.com/jobs")).toBe(true);
    expect(listPageAllowed(undefined)).toBe(true);
  });
});

describe("cardsToSend", () => {
  it("keeps only web links with text, within the limits", () => {
    expect(
      cardsToSend([
        { url: "https://list.example.com/jobs/info/1", title: "Role", text: " Role\nAcme " },
        { url: "javascript:alert(1)", title: "x", text: "x" },
        { url: "https://list.example.com/jobs/info/2", title: 5, text: "  " },
        "not a card",
        null,
      ]),
    ).toEqual([{ url: "https://list.example.com/jobs/info/1", title: "Role", text: "Role\nAcme" }]);
  });

  it("sends nothing when the page handed back something else", () => {
    expect(cardsToSend(undefined)).toEqual([]);
    expect(cardsToSend({ url: "https://list.example.com/jobs/info/1" })).toEqual([]);
  });
});

describe("listRequest", () => {
  afterEach(() => vi.useRealTimers());

  it("posts the cards to Northstar with the extension key and a time limit", () => {
    vi.useFakeTimers();
    const cards = [{ url: "https://list.example.com/jobs/info/1", title: "Role", text: "Role" }];
    const { url, init } = listRequest(
      { apiOrigin: "http://127.0.0.1:8787", token: "test-key" },
      cards,
    );
    expect(url).toBe("http://127.0.0.1:8787/jobs/capture-list");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer test-key",
    });
    expect(JSON.parse(String(init.body))).toEqual({ cards });
    expect(init.signal?.aborted).toBe(false);
    vi.advanceTimersByTime(LIST_TIMEOUT_MS);
    expect(init.signal?.aborted).toBe(true);
  });
});

describe("foundWords", () => {
  it("says how many jobs it found on the button", () => {
    expect(foundWords(23)).toEqual({
      button: "Save 23 jobs from this page",
      line: "Northstar found 23 jobs on this page. Check it's the list you want, then save.",
    });
    expect(foundWords(1).button).toBe("Save 1 job from this page");
  });

  it("says when it found none, and where to try", () => {
    expect(foundWords(0).line).toBe(
      "Northstar didn't find any jobs on this page. Try it on a page that lists jobs.",
    );
  });
});

const answer = (over: Record<string, unknown>) => ({
  saved: 0,
  alreadySaved: 0,
  leftOut: 0,
  notJobs: 0,
  failed: 0,
  notTried: 0,
  stoppedBy: null,
  ...over,
});

describe("listMessage", () => {
  it("says how many were new and how many were already saved", () => {
    expect(listMessage(200, answer({ saved: 18, alreadySaved: 5 }))).toBe(
      "Saved 18 new jobs. 5 were already saved.",
    );
  });

  it("says nothing new was saved on a second click", () => {
    expect(listMessage(200, answer({ alreadySaved: 23 }))).toBe(
      "Nothing new: all 23 were already saved.",
    );
  });

  it("says how many were left out and what to do", () => {
    expect(listMessage(200, answer({ saved: 2, leftOut: 3 }))).toBe(
      "Saved 2 new jobs. 3 are on sites Northstar doesn't read. Open each one and use Save to Northstar there.",
    );
  });

  it("says one job left out is on a site Northstar doesn't read, naming no site", () => {
    expect(listMessage(200, answer({ saved: 2, leftOut: 1 }))).toBe(
      "Saved 2 new jobs. 1 is on a site Northstar doesn't read. Open it and use Save to Northstar there.",
    );
  });

  it("says why it stopped early", () => {
    expect(listMessage(200, answer({ saved: 1, notTried: 4, stoppedBy: "paused" }))).toBe(
      "Saved 1 new job. 4 were not saved because Northstar's AI help is paused. Try again later.",
    );
    expect(listMessage(200, answer({ saved: 1, notTried: 1, stoppedBy: "time" }))).toBe(
      "Saved 1 new job. 1 was not saved yet. Click Save every job on this page again to finish.",
    );
  });

  it("names cards that weren't jobs and ones it couldn't read", () => {
    expect(listMessage(200, answer({ notJobs: 2, failed: 1 }))).toBe(
      "2 didn't look like a job. Northstar couldn't read 1. Try again in a minute.",
    );
  });

  it("uses the one-page save's words when Northstar can't be reached or refuses the key", () => {
    expect(listMessage(0, null)).toBe(
      "Northstar isn't running on this computer. Start it, then try again.",
    );
    expect(listMessage(401, null)).toBe(
      "Northstar didn't accept the extension key. Check it in the extension's options.",
    );
  });

  it("says Northstar is still saving when the popup stopped waiting, not that it isn't running", () => {
    expect(listErrorMessage(new DOMException("timed out", "TimeoutError"))).toBe(
      "Northstar is still saving these jobs. Wait a minute, then click Save every job on this page again to see what's left.",
    );
    expect(listErrorMessage(new TypeError("Failed to fetch"))).toBe(
      "Northstar isn't running on this computer. Start it, then try again.",
    );
  });

  it("asks Paul to wait while another list is still saving", () => {
    expect(listMessage(409, null)).toBe(
      "Northstar is still saving another list. Wait a minute, then try again.",
    );
  });

  it("doesn't trust an answer that isn't counts", () => {
    expect(listMessage(200, { saved: "lots" })).toBe(
      "Northstar's answer didn't make sense to the extension. Reload the extension, then try again.",
    );
  });
});
