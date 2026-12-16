import { describe, expect, it } from "vitest";
import { fakeWeb } from "../test/fake-web.js";
import { readTitle } from "./feed.js";
import { BoardUnavailable, listBoard } from "./list.js";
import { isKnownPlace } from "./text.js";

// RSS, Atom and JSON Feed watches (NS-282 slice 2), on a fake web. Every company, link and posting
// is invented; no test calls the network.

const FEED = "https://jobs.example.com/feed.xml";
const board = { ats: "feed" as const, board: FEED };
// The poll's clock: every fixture date is before it, except the one future date.
const NOW = new Date("2026-11-28T12:00:00Z");

function served(body: string | object, contentType = "application/rss+xml") {
  return fakeWeb({ [FEED]: { body, contentType } }).deps;
}

const rss = (items: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Example jobs</title>${items}</channel></rss>`;

describe("listBoard for an RSS feed (NS-282 slice 2)", () => {
  it("turns an item into a job with its title, company, link, date and description", async () => {
    const deps = served(
      rss(`<item>
        <title>Globex: Senior Backend Engineer (Remote)</title>
        <link>https://jobs.example.com/postings/101?utm_source=rss</link>
        <pubDate>Mon, 23 Nov 2026 10:00:00 GMT</pubDate>
        <description>&lt;p&gt;We build things &amp;amp; ship them.&lt;/p&gt;</description>
      </item>`),
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.url).toBe("https://jobs.example.com/postings/101");
    expect(p?.extraction).toMatchObject({ method: "text", ats: null, atsPostingId: null });
    expect(p?.extraction.fields).toMatchObject({
      company: "Globex",
      title: "Senior Backend Engineer (Remote)",
      remote: "remote",
      postedAt: new Date("2026-11-23T10:00:00Z"),
      description: "We build things & ship them.",
    });
  });

  it("prefers content:encoded, and reads CDATA as literal text", async () => {
    const deps = served(
      rss(`<item>
        <title>Data Scientist at Initech</title>
        <link>https://jobs.example.com/postings/102</link>
        <description>Short.</description>
        <content:encoded><![CDATA[<p>Long &amp; detailed.</p>]]></content:encoded>
      </item>`),
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.extraction.fields).toMatchObject({
      title: "Data Scientist",
      company: "Initech",
      description: "Long & detailed.",
    });
  });

  it("skips items with no link, a non-https link, or a link on a site whose terms forbid reads", async () => {
    const deps = served(
      rss(`
        <item><title>Engineer at A Corp</title></item>
        <item><title>Engineer at B Corp</title><link>http://jobs.example.com/postings/1</link></item>
        <item><title>Engineer at C Corp</title><link>https://www.linkedin.com/jobs/view/1</link></item>
        <item><title>Engineer at D Corp</title><link>not a url</link></item>
        <item><title>Engineer at F Corp</title><link>https://www.workatastartup.com/jobs/6</link></item>
        <item><title>Engineer at E Corp</title><link>https://jobs.example.com/postings/5</link></item>`),
    );
    const postings = await listBoard(deps, board, NOW);
    expect(postings.map((p) => p.url)).toEqual(["https://jobs.example.com/postings/5"]);
  });

  it("never stores a bidi override or control character, however the feed escapes it", async () => {
    const deps = served(
      rss(`<item>
        <title>Glo&#x202E;bex: Backend&amp;#x200B; Engineer</title>
        <link>https://jobs.example.com/postings/103</link>
        <description>About&amp;#x202E;us&#7;</description>
      </item>`),
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.extraction.fields).toMatchObject({
      company: "Globex",
      title: "Backend Engineer",
      description: "Aboutus",
    });
  });

  it("gives a date in the future no posted date, so it can't stay fresh", async () => {
    const deps = served(
      rss(`<item><title>Engineer at Globex</title><link>https://jobs.example.com/p/1</link>
        <pubDate>Mon, 01 Jan 2029 00:00:00 GMT</pubDate></item>`),
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.extraction.fields.postedAt).toBeNull();
  });

  it("gives an impossible date no posted date", async () => {
    const deps = served(
      rss(`<item><title>Engineer at Globex</title><link>https://jobs.example.com/p/1</link>
        <pubDate>Fri, 01 Jan 2300 00:00:00 GMT</pubDate></item>`),
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.extraction.fields.postedAt).toBeNull();
  });
});

describe("listBoard for an Atom feed (NS-282 slice 2)", () => {
  it("reads each entry's alternate link, title, date and content", async () => {
    const deps = served(
      `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Jobs</title>
        <entry>
          <title type="text">Product Designer at Hooli</title>
          <link rel="self" href="https://jobs.example.com/api/entries/7"/>
          <link rel="alternate" href="https://jobs.example.com/postings/7?a=1&amp;b=2"/>
          <published>2026-11-20T09:30:00Z</published>
          <updated>2026-11-22T09:30:00Z</updated>
          <content type="html">&lt;b&gt;Design&lt;/b&gt; with us.</content>
        </entry>
      </feed>`,
      "application/atom+xml",
    );
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.url).toBe("https://jobs.example.com/postings/7?a=1&b=2");
    expect(p?.extraction.fields).toMatchObject({
      title: "Product Designer",
      company: "Hooli",
      postedAt: new Date("2026-11-20T09:30:00Z"),
      description: "Design with us.",
    });
  });
});

describe("listBoard for a JSON Feed (NS-282 slice 2)", () => {
  it("reads each item's url, title, date and plain or HTML content", async () => {
    const deps = served(
      {
        version: "https://jsonfeed.org/version/1.1",
        title: "Jobs",
        items: [
          {
            id: "1",
            url: "https://jobs.example.com/postings/201",
            title: "Umbrella: Site Reliability Engineer",
            date_published: "2026-11-21T08:00:00Z",
            content_text: "Keep it running.\nOn call one week in six.",
          },
          {
            id: "2",
            url: "https://jobs.example.com/postings/202",
            title: "We're hiring!",
            content_html: "<p>Many roles.</p>",
          },
        ],
      },
      "application/feed+json",
    );
    const postings = await listBoard(deps, board, NOW);
    expect(postings.map((p) => p.extraction.fields)).toMatchObject([
      {
        company: "Umbrella",
        title: "Site Reliability Engineer",
        postedAt: new Date("2026-11-21T08:00:00Z"),
        description: "Keep it running.\nOn call one week in six.",
      },
      { company: null, title: null, description: "Many roles." },
    ]);
  });

  it("says the feed is unavailable for JSON that isn't a JSON Feed", async () => {
    await expect(listBoard(served({ items: [] }), board, NOW)).rejects.toBeInstanceOf(
      BoardUnavailable,
    );
  });
});

describe("listBoard refuses a feed it can't read safely (NS-282 slice 2)", () => {
  it("refuses a feed that declares a DOCTYPE, so no entity it defines is ever expanded", async () => {
    const laughs = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "lol"><!ENTITY b "&a;&a;&a;&a;">]><rss><channel><item><title>&b;</title><link>https://jobs.example.com/p/1</link></item></channel></rss>`;
    await expect(listBoard(served(laughs), board, NOW)).rejects.toThrow("declares a DOCTYPE");
  });

  it("says the feed is unavailable for HTML, plain text or XML with no items", async () => {
    for (const body of ["<html><body>Jobs</body></html>", "jobs!", "<rss><channel/></rss>"]) {
      await expect(listBoard(served(body, "text/html"), board, NOW)).rejects.toBeInstanceOf(
        BoardUnavailable,
      );
    }
  });

  it("says the feed is unavailable when it answers with an error", async () => {
    const { deps } = fakeWeb({ [FEED]: { status: 500, body: "down" } });
    await expect(listBoard(deps, board, NOW)).rejects.toThrow("the feed answered 500");
  });

  it("carries the feed's status, so a gone feed can be told from a failing one (NS-357)", async () => {
    const { deps } = fakeWeb({ [FEED]: { status: 404, body: "gone" } });
    const error = await listBoard(deps, board, NOW).catch((e: unknown) => e);
    expect(error instanceof BoardUnavailable && error.status).toBe(404);
  });

  it("refuses a feed that redirects to a site whose terms forbid automated reads", async () => {
    const { deps } = fakeWeb({
      [FEED]: { status: 301, location: "https://www.linkedin.com/jobs/feed" },
      "https://www.linkedin.com/jobs/feed": { body: rss("") },
    });
    await expect(listBoard(deps, board, NOW)).rejects.toThrow(
      "www.linkedin.com doesn't allow automated reading",
    );
  });
});

describe("readTitle (NS-282 slice 2)", () => {
  it("reads 'Role at Company' and 'Company: Role'", () => {
    expect([readTitle("Staff Engineer at Acme"), readTitle("Acme: Staff Engineer")]).toEqual([
      { title: "Staff Engineer", company: "Acme" },
      { title: "Staff Engineer", company: "Acme" },
    ]);
  });

  it("guesses no company when both forms fit the title", () => {
    expect(readTitle("Globex: Engineer at Night")).toEqual({
      title: "Globex: Engineer at Night",
      company: null,
    });
  });

  it("keeps a title naming a role with no company, and guesses nothing else", () => {
    expect([
      readTitle("Staff Engineer"),
      readTitle("Acme is hiring"),
      readTitle("Engineer at Engineering Manager"),
      readTitle("Engineer at https://acme.example.com"),
    ]).toEqual([
      { title: "Staff Engineer", company: null },
      { title: null, company: null },
      { title: "Engineer at Engineering Manager", company: null },
      { title: null, company: null },
    ]);
  });
});

describe("readTitle's other forms (NS-363)", () => {
  it("reads 'Company - Role' with a hyphen, en dash or em dash", () => {
    expect([
      readTitle("Acme - Staff Engineer"),
      readTitle("Acme \u2013 Staff Engineer"),
      readTitle("Acme \u2014 Staff Engineer"),
    ]).toEqual(new Array(3).fill({ title: "Staff Engineer", company: "Acme" }));
  });

  it("reads 'Company is hiring a Role' and 'Role | Company | Place'", () => {
    expect([
      readTitle("Globex is hiring a Backend Developer"),
      readTitle("Globex is hiring an Engineering Manager"),
      readTitle("Globex is hiring Backend Developers"),
      readTitle("Backend Developer | Globex | Berlin, Germany"),
    ]).toEqual([
      { title: "Backend Developer", company: "Globex" },
      { title: "Engineering Manager", company: "Globex" },
      { title: "Backend Developers", company: "Globex" },
      { title: "Backend Developer", company: "Globex" },
    ]);
  });

  it("reads a title the first two forms read exactly as before, whatever else it holds", () => {
    expect([
      readTitle("Globex: Senior Engineer (Platform)"),
      readTitle("Senior Engineer at Globex | Berlin"),
      readTitle("Acme: Backend Engineer | Berlin"),
      readTitle("Globex: Backend Engineer - Remote"),
    ]).toEqual([
      { title: "Senior Engineer (Platform)", company: "Globex" },
      { title: "Senior Engineer", company: "Globex | Berlin" },
      { title: "Backend Engineer | Berlin", company: "Acme" },
      { title: "Backend Engineer - Remote", company: "Globex" },
    ]);
  });

  it("never takes a parenthesis, or the second of two fields, as the company", () => {
    const titles = [
      "Backend Engineer (Globex)",
      "Backend Engineer (Python)",
      "Senior Engineer | London",
      "Backend Engineer | Globex",
    ];
    expect(titles.map(readTitle)).toEqual(titles.map((title) => ({ title, company: null })));
  });

  it("guesses no company from a work mode, terms, a level, a place list or a sentence about hiring", () => {
    const titles = [
      "Remote - Backend Engineer",
      "We are hiring - Backend Engineer",
      "Hiring now - Backend Engineer",
      "Berlin, Germany - Backend Engineer",
      "Who is hiring a Backend Engineer",
      "Backend Engineer | Remote | Berlin",
      "Backend Engineer | Full-time | Berlin",
      "Backend Engineer | Senior | Berlin",
    ];
    expect(titles.map(readTitle)).toEqual(titles.map((title) => ({ title, company: null })));
  });

  it("guesses no company from two dashes, a role on both sides or two later forms that fit", () => {
    const titles = [
      "Acme - Backend Engineer - Remote",
      "Senior Engineer - Staff Engineer",
      "Acme - Backend Engineer | Globex | Berlin",
    ];
    expect(titles.map(readTitle)).toEqual(titles.map((title) => ({ title, company: null })));
  });

  it("never stores a link or address as the company in a later form", () => {
    expect([
      readTitle("https://acme.example.com - Backend Engineer"),
      readTitle("jobs@example.com is hiring a Backend Engineer"),
      readTitle("Backend Engineer | www.example.com | Berlin"),
    ]).toEqual(new Array(3).fill({ title: null, company: null }));
  });
});

describe("readTitle and place names (NS-364)", () => {
  it("never takes a known place as the company in the newer forms", () => {
    const titles = [
      "Backend Engineer | London | Remote",
      "Berlin - Backend Engineer",
      "NYC - Backend Engineer",
      "Backend Engineer | San Francisco | Hybrid",
      "Backend Engineer | CA | Remote",
      "Germany is hiring a Backend Engineer",
    ];
    expect(titles.map(readTitle)).toEqual(titles.map((title) => ({ title, company: null })));
  });

  it("still reads a company whose name only contains a place", () => {
    expect([
      readTitle("Backend Engineer | Boston Dynamics | Boston"),
      readTitle("Berlin Brands Group - Backend Engineer"),
    ]).toEqual([
      { title: "Backend Engineer", company: "Boston Dynamics" },
      { title: "Backend Engineer", company: "Berlin Brands Group" },
    ]);
  });

  it("reads 'Role at Company' and 'Company: Role' exactly as before", () => {
    expect([
      readTitle("Backend Engineer at Globex"),
      readTitle("Globex: Backend Engineer"),
    ]).toEqual(new Array(2).fill({ title: "Backend Engineer", company: "Globex" }));
  });
});

describe("isKnownPlace (NS-364)", () => {
  it("matches a whole field in any case and spacing, never a word inside a name", () => {
    expect(
      ["London", "  new   york ", "SF Bay Area", "Zu\u0308rich", "Boston Dynamics", "Globex"].map(
        isKnownPlace,
      ),
    ).toEqual([true, true, true, true, false, false]);
  });
});

describe("readTitle's other forms (NS-410)", () => {
  it("reads 'Role @ Company' like 'Role at Company'", () => {
    expect(readTitle("Senior Engineer @ Acme")).toEqual({
      title: "Senior Engineer",
      company: "Acme",
    });
  });

  it("reads 'is looking for' and 'seeks' like 'is hiring'", () => {
    expect([
      readTitle("Globex is looking for a Staff Engineer"),
      readTitle("Initech seeks an Engineering Manager"),
    ]).toEqual([
      { title: "Staff Engineer", company: "Globex" },
      { title: "Engineering Manager", company: "Initech" },
    ]);
  });

  it("reads no company from a title holding both 'at' and '@'", () => {
    // Cut at the last mark, the title side keeps an '@', which no stored field may hold.
    expect(readTitle("Engineer @ Acme at Night")).toEqual({ title: null, company: null });
  });
});

describe("readTitle's NS-410 forms refuse what isn't plain (review)", () => {
  it("takes no place, mode or sentence after '@' as the company", () => {
    expect([
      readTitle("Senior Engineer @ Remote"),
      readTitle("Senior Engineer @ Berlin"),
      readTitle("Acme is hiring a Senior Engineer @ Remote"),
      // A stored title may not hold "@" (`usable`), so each stays a draft with no title.
    ]).toEqual(new Array(3).fill({ title: null, company: null }));
  });

  it("takes no team as the company of a hiring title", () => {
    expect(readTitle("Our team seeks a Senior Engineer")).toEqual({
      title: "Our team seeks a Senior Engineer",
      company: null,
    });
  });
});

describe("readTitle keeps NS-363's 'is hiring' reading (NS-410 review)", () => {
  it("still reads a company that starts with 'The' or a lowercase word", () => {
    expect([
      readTitle("The Browser Company is hiring a Senior Engineer"),
      readTitle("dbt Labs is hiring a Senior Engineer"),
    ]).toEqual([
      { title: "Senior Engineer", company: "The Browser Company" },
      { title: "Senior Engineer", company: "dbt Labs" },
    ]);
  });
});

it("normalizes structured aggregator jobs and rejects expired, stale, scam and restricted rows", async () => {
  const row = {
    "@type": "JobPosting",
    title: "Senior Engineer",
    hiringOrganization: { name: "Globex" },
    url: "https://example.com/job/1",
    jobLocationType: "TELECOMMUTE",
    datePosted: "2026-11-27",
    baseSalary: { currency: "USD", value: { minValue: 50, maxValue: 60, unitText: "HOUR" } },
  };
  const deps = served(
    {
      "@graph": [
        row,
        { ...row, validThrough: "2026-11-27" },
        { ...row, datePosted: "2025-01-01" },
        { ...row, description: "Pay an application fee of $50" },
        { ...row, url: "https://www.indeed.com/jobs/1" },
      ],
    },
    "application/json",
  );
  const posts = await listBoard(deps, board, NOW);
  expect(posts).toHaveLength(1);
  expect(posts[0]?.extraction.fields).toMatchObject({
    company: "Globex",
    title: "Senior Engineer",
    remote: "remote",
    seniority: "senior",
    salaryMin: 104000,
    salaryMax: 124800,
    salaryPeriod: "year",
  });
});

it("reads an Arbeitnow jobs response without treating tags as qualifications", async () => {
  const deps = served(
    {
      data: [
        {
          slug: "test",
          title: "Engineer",
          company_name: "Globex",
          url: "https://example.com/1",
          location: "Berlin",
          remote: true,
          created_at: NOW.getTime() / 1000,
          description: "<p>Build apps</p>",
          tags: ["Go"],
        },
      ],
    },
    "application/json",
  );
  expect((await listBoard(deps, board, NOW))[0]?.extraction.fields).toMatchObject({
    company: "Globex",
    location: "Berlin",
    remote: "remote",
    postedAt: NOW,
    requirements: [],
  });
});

it("keeps a fee disclaimer and honors the last day of an undated posting", async () => {
  const deps = served(
    {
      "@graph": [
        {
          "@type": "JobPosting",
          url: "https://example.com/role",
          title: "Engineer",
          hiringOrganization: "Globex",
          description: "We never ask you to pay an application fee.",
          validThrough: "2027-06-01",
          baseSalary: { currency: "EUR", value: { value: 5000, unitText: "MONTH" } },
        },
      ],
    },
    "application/json",
  );
  const posts = await listBoard(deps, board, NOW);
  expect(posts[0]?.expiresAt).toEqual(new Date("2027-06-01T23:59:59.999Z"));
  expect(posts[0]?.extraction.fields).toMatchObject({
    salaryPeriod: "month",
    salaryMin: 5000,
    salaryCurrency: "EUR",
  });
});

it("accepts literal HTML declarations in CDATA only", async () => {
  const rss =
    "<rss><channel><item><title>Globex | Sales Associate</title><link>https://jobs.example.com/role</link><description><![CDATA[<!DOCTYPE html><p>Sell products</p>]]></description></item></channel></rss>";
  expect(await listBoard(served(rss), board, NOW)).toHaveLength(1);
  await expect(listBoard(served(`<!DOCTYPE rss>${rss}`), board, NOW)).rejects.toThrow("DOCTYPE");
});
