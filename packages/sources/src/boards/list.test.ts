import { describe, expect, it } from "vitest";
import { detectAts } from "../ats/detect.js";
import { fakeWeb, type Page } from "../test/fake-web.js";
import { BoardUnavailable, listBoard, listBoardRead, postingPrefix } from "./list.js";

// Synthetic board responses shaped like each ATS's public JSON (invented companies and ids).
const LEVER_ID = "0c9a4b1e-1111-4222-8333-444455556666";
const ASHBY_ID = "7d2e9f30-aaaa-4bbb-8ccc-ddddeeeeffff";

const GH =
  "https://boards-api.greenhouse.io/v1/boards/globex/jobs?content=true&pay_transparency=true";
const LEVER = "https://api.lever.co/v0/postings/initech?mode=json";
const ASHBY = "https://api.ashbyhq.com/posting-api/job-board/hooli?includeCompensation=true";
const SR = "https://api.smartrecruiters.com/v1/companies/Acme/postings?limit=100";
const WORKABLE = "https://apply.workable.com/api/v1/widget/accounts/umbrella?details=true";

describe("listBoard", () => {
  it("maps a Greenhouse board to postings with ids, canonical links and fields", async () => {
    const { deps } = fakeWeb({
      [GH]: {
        body: {
          jobs: [
            {
              id: 4012345,
              title: "Backend Engineer",
              company_name: "Globex",
              absolute_url: "https://globex.example.com/careers?gh_jid=4012345",
              location: { name: "Remote - US" },
              content: "&lt;p&gt;Build APIs.&lt;/p&gt;",
              first_published: "2026-11-25T11:40:00Z",
            },
          ],
        },
      },
    });
    const [p] = await listBoard(deps, { ats: "greenhouse", board: "globex" });
    expect(p?.url).toBe("https://boards.greenhouse.io/globex/jobs/4012345");
    expect(p?.extraction).toMatchObject({ ats: "greenhouse", atsPostingId: "4012345" });
    expect(p?.extraction.fields).toMatchObject({
      title: "Backend Engineer",
      company: "Globex",
      remote: "remote",
      description: "Build APIs.",
      postedAt: new Date("2026-11-25T11:40:00Z"),
    });
  });

  it("a Greenhouse posting without a company name takes the board's name, not a draft", async () => {
    const { deps } = fakeWeb({ [GH]: { body: { jobs: [{ id: 5, title: "Analyst" }] } } });
    const [p] = await listBoard(deps, { ats: "greenhouse", board: "globex" });
    expect(p?.extraction.fields.company).toBe("globex");
  });

  it("maps a Lever board, the company being the board slug", async () => {
    const { deps } = fakeWeb({
      [LEVER]: {
        body: [{ id: LEVER_ID, text: "Platform Engineer", createdAt: 1764070800000 }],
      },
    });
    const [p] = await listBoard(deps, { ats: "lever", board: "initech" });
    expect(p?.url).toBe(`https://jobs.lever.co/initech/${LEVER_ID}`);
    expect(p?.extraction.atsPostingId).toBe(LEVER_ID);
    expect(p?.extraction.fields.company).toBe("initech");
  });

  it("maps an Ashby board", async () => {
    const { deps } = fakeWeb({
      [ASHBY]: { body: { jobs: [{ id: ASHBY_ID.toUpperCase(), title: "Data Engineer" }] } },
    });
    const [p] = await listBoard(deps, { ats: "ashby", board: "hooli" });
    expect(p?.url).toBe(`https://jobs.ashbyhq.com/hooli/${ASHBY_ID}`);
    expect(p?.extraction.atsPostingId).toBe(ASHBY_ID);
  });

  it("maps a SmartRecruiters board, with its released date and location", async () => {
    const { deps } = fakeWeb({
      [SR]: {
        body: {
          totalFound: 1,
          content: [
            {
              id: "744000012345678",
              name: "Site Reliability Engineer",
              releasedDate: "2026-11-25T10:00:00.000Z",
              company: { name: "Acme Corp" },
              location: { city: "Austin", region: "TX", country: "us", remote: false },
              experienceLevel: { label: "Mid-Senior Level" },
            },
          ],
        },
      },
    });
    const [p] = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect(p?.url).toBe("https://jobs.smartrecruiters.com/Acme/744000012345678");
    expect(p?.extraction).toMatchObject({
      ats: "smartrecruiters",
      atsPostingId: "744000012345678",
    });
    expect(p?.extraction.fields).toMatchObject({
      title: "Site Reliability Engineer",
      company: "Acme Corp",
      location: "Austin, TX, US",
      remote: "onsite",
      seniority: "Mid-Senior Level",
      postedAt: new Date("2026-11-25T10:00:00.000Z"),
    });
  });

  it("maps a Workable board, with its description and remote flag", async () => {
    const { deps } = fakeWeb({
      [WORKABLE]: {
        body: {
          name: "Umbrella",
          jobs: [
            {
              title: "Frontend Engineer",
              shortcode: "A1B2C3D4E5",
              telecommuting: true,
              city: "Denver",
              state: "Colorado",
              country: "United States",
              published_on: "2026-11-24",
              description: "<p>Ship the web app.</p>",
            },
          ],
        },
      },
    });
    const [p] = await listBoard(deps, { ats: "workable", board: "umbrella" });
    expect(p?.url).toBe("https://apply.workable.com/umbrella/j/A1B2C3D4E5");
    expect(p?.extraction).toMatchObject({ ats: "workable", atsPostingId: "umbrella/A1B2C3D4E5" });
    expect(p?.extraction.fields).toMatchObject({
      title: "Frontend Engineer",
      company: "Umbrella",
      location: "Denver, Colorado, United States",
      remote: "remote",
      description: "Ship the web app.",
      postedAt: new Date("2026-11-24T00:00:00Z"),
    });
  });

  it("scopes Workable ids by the account in lower case, whatever case the board was typed in", async () => {
    const { deps } = fakeWeb({
      "https://apply.workable.com/api/v1/widget/accounts/Umbrella?details=true": {
        body: { jobs: [{ title: "QA", shortcode: "ZZ11" }] },
      },
    });
    const [p] = await listBoard(deps, { ats: "workable", board: "Umbrella" });
    expect(p?.extraction.atsPostingId).toBe("umbrella/ZZ11");
  });

  it("an empty board is an empty list, not a failure", async () => {
    const { deps } = fakeWeb({ [GH]: { body: { jobs: [] } } });
    expect(await listBoard(deps, { ats: "greenhouse", board: "globex" })).toEqual([]);
  });

  it("a board that answers an error status throws BoardUnavailable with the status", async () => {
    const { deps } = fakeWeb({ [LEVER]: { status: 503, body: "busy" } });
    await expect(listBoard(deps, { ats: "lever", board: "initech" })).rejects.toThrow(
      new BoardUnavailable("the board answered 503", 503),
    );
  });

  it("a board whose JSON changed shape throws BoardUnavailable instead of storing junk", async () => {
    const { deps } = fakeWeb({ [ASHBY]: { body: { postings: [] } } });
    await expect(listBoard(deps, { ats: "ashby", board: "hooli" })).rejects.toThrow(
      new BoardUnavailable("the board's response didn't have the expected shape"),
    );
  });

  it("odd character codes in a posting decode safely instead of failing the board", async () => {
    const { deps } = fakeWeb({
      [GH]: {
        body: {
          jobs: [
            { id: 1, title: "Engineer &#99999999;", content: "a&#0;b &#xD800; c" },
            { id: 2, title: "Designer" },
          ],
        },
      },
    });
    const list = await listBoard(deps, { ats: "greenhouse", board: "globex" });
    expect(list.map((p) => p.extraction.fields.title)).toEqual([
      "Engineer &#99999999;",
      "Designer",
    ]);
    expect(list[0]?.extraction.fields.description).toBe("a&#0;b &#xD800; c");
  });

  it("skips postings whose ids aren't the ATS's id shape, so a link can't be bent", async () => {
    const { deps } = fakeWeb({
      [LEVER]: {
        body: [
          { id: "../other-co/x", text: "Bent" },
          { id: LEVER_ID.toUpperCase(), text: "Platform Engineer" },
        ],
      },
    });
    const list = await listBoard(deps, { ats: "lever", board: "initech" });
    expect(list.map((p) => [p.url, p.extraction.atsPostingId])).toEqual([
      [`https://jobs.lever.co/initech/${LEVER_ID}`, LEVER_ID],
    ]);
  });

  it("reads at most 2,000 postings from one board", async () => {
    const many = Array.from({ length: 2_005 }, (_, i) => ({ id: i + 1, title: `Role ${i}` }));
    const { deps } = fakeWeb({ [GH]: { body: { jobs: many } } });
    expect(await listBoard(deps, { ats: "greenhouse", board: "globex" })).toHaveLength(2_000);
  });

  it("skips one malformed posting and keeps the rest", async () => {
    const { deps } = fakeWeb({
      [LEVER]: {
        body: [{ text: "no id" }, { id: LEVER_ID, text: "Platform Engineer" }],
      },
    });
    const list = await listBoard(deps, { ats: "lever", board: "initech" });
    expect(list.map((p) => p.extraction.atsPostingId)).toEqual([LEVER_ID]);
  });
});

// NS-260: a Workday career site's public job search (synthetic tenant and postings).
describe("listBoard on a Workday career site", () => {
  const WD = "https://initech.wd5.myworkdayjobs.com/wday/cxs/initech/Careers/jobs";
  const NOW = new Date("2026-11-27T12:00:00Z");
  const board = { ats: "workday", board: "initech.wd5/Careers" } as const;

  it("asks the site's job search once, as a POST for the first page", async () => {
    const { deps, sent } = fakeWeb({ [WD]: { body: { total: 0, jobPostings: [] } } });
    await listBoard(deps, board, NOW);
    expect(sent.map((s) => [s.url, s.method, s.body && JSON.parse(s.body)])).toEqual([
      [WD, "POST", { appliedFacets: {}, limit: 20, offset: 0, searchText: "" }],
    ]);
  });

  it("maps a posting to its site link, tenant-scoped id and fields", async () => {
    const { deps } = fakeWeb({
      [WD]: {
        body: {
          total: 1,
          jobPostings: [
            {
              title: "Backend Engineer",
              externalPath: "/job/New-York-NY/Backend-Engineer_R-1001",
              locationsText: "New York, NY",
              postedOn: "Posted 2 Days Ago",
              remoteType: "Hybrid",
              bulletFields: ["R-1001"],
            },
          ],
        },
      },
    });
    const [p] = await listBoard(deps, board, NOW);
    const url =
      "https://initech.wd5.myworkdayjobs.com/Careers/job/New-York-NY/Backend-Engineer_R-1001";
    expect(p?.url).toBe(url);
    expect(p?.extraction).toMatchObject({ method: "ats_api", ats: "workday" });
    // The same id `jobs add` reads from the posting's link, so the two dedupe.
    const added = detectAts(url);
    expect([p?.extraction.atsPostingId, added?.ats === "workday" && added.postingId]).toEqual([
      "initech/R-1001",
      "initech/R-1001",
    ]);
    expect(p?.extraction.fields).toMatchObject({
      title: "Backend Engineer",
      company: "initech",
      location: "New York, NY",
      remote: "hybrid",
      description: null,
      postedAt: new Date("2026-11-25T12:00:00Z"),
    });
  });

  it("skips a posting whose path isn't a job path, so a link can't be bent", async () => {
    const { deps } = fakeWeb({
      [WD]: {
        body: {
          jobPostings: [
            { title: "Bent", externalPath: "/../../other/job/x_R-1" },
            { title: "Off site", externalPath: "https://evil.example/job/x_R-2" },
            { title: "No id", externalPath: "/job/Remote/Engineer" },
            { title: "Analyst", externalPath: "/job/Remote/Analyst_R-1002" },
          ],
        },
      },
    });
    const list = await listBoard(deps, board, NOW);
    expect(list.map((p) => p.extraction.atsPostingId)).toEqual(["initech/R-1002"]);
  });

  it("a redirect or an error status is BoardUnavailable, not an empty board", async () => {
    const moved = fakeWeb({ [WD]: { status: 302, location: "https://initech.example/login" } });
    await expect(listBoard(moved.deps, board, NOW)).rejects.toThrow(
      new BoardUnavailable("the board answered 302", 302),
    );
    const busy = fakeWeb({ [WD]: { status: 503, body: "busy" } });
    await expect(listBoard(busy.deps, board, NOW)).rejects.toThrow(
      new BoardUnavailable("the board answered 503", 503),
    );
  });

  it("a stored Workday board that isn't tenant.wdN/site is refused before any request", async () => {
    const { deps, asked } = fakeWeb({});
    await expect(listBoard(deps, { ats: "workday", board: "initech" }, NOW)).rejects.toThrow(
      new BoardUnavailable("the stored Workday board isn't tenant.wdN/site"),
    );
    expect(asked).toEqual([]);
  });
});

// NS-374 item 30: the two listings that page and give no description are read page by page, and
// each posting names where its details are.
describe("listBoard pages through SmartRecruiters and Workday", () => {
  const srPosting = (n: number) => ({ id: String(744000000000000 + n), name: `Engineer ${n}` });
  const srPage = (from: number, count: number, totalFound?: number) => ({
    body: {
      content: Array.from({ length: count }, (_, i) => srPosting(from + i)),
      ...(totalFound === undefined ? {} : { totalFound }),
    },
  });

  it("reads SmartRecruiters' next pages by offset while each page is full", async () => {
    const { deps, asked } = fakeWeb({
      [SR]: srPage(0, 100),
      [`${SR}&offset=100`]: srPage(100, 100),
      [`${SR}&offset=200`]: srPage(200, 7),
    });
    const list = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect([list.length, asked]).toEqual([207, [SR, `${SR}&offset=100`, `${SR}&offset=200`]]);
  });

  it("stops at SmartRecruiters' totalFound without asking for an empty page", async () => {
    const { deps, asked } = fakeWeb({ [SR]: srPage(0, 100, 100) });
    await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect(asked).toEqual([SR]);
  });

  it("keeps the pages read when a later SmartRecruiters page fails", async () => {
    const { deps } = fakeWeb({
      [SR]: srPage(0, 100),
      [`${SR}&offset=100`]: { status: 503, body: "busy" },
    });
    const list = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect(list).toHaveLength(100);
  });

  it("reads at most 10 SmartRecruiters pages", async () => {
    const pages: Record<string, Page> = { [SR]: srPage(0, 100) };
    for (let n = 1; n <= 11; n++) pages[`${SR}&offset=${n * 100}`] = srPage(n * 100, 100);
    const { deps, asked } = fakeWeb(pages);
    const list = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect([list.length, asked.length]).toEqual([1000, 10]);
  });

  it("names each SmartRecruiters posting's details by the board and its numeric id", async () => {
    const { deps } = fakeWeb({ [SR]: srPage(0, 1) });
    const [p] = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect(p?.detail).toEqual({ kind: "smartrecruiters", company: "Acme", id: "744000000000000" });
  });

  const WD = "https://initech.wd5.myworkdayjobs.com/wday/cxs/initech/Careers/jobs";
  const NOW = new Date("2026-11-27T12:00:00Z");
  const board = { ats: "workday", board: "initech.wd5/Careers" } as const;
  const wdPosting = (n: number) => ({
    title: `Engineer ${n}`,
    externalPath: `/job/Remote/Engineer_R-${1000 + n}`,
  });

  // Workday's search is one URL for every page: the page is the POST body's offset.
  function workdaySearch(pages: Record<number, { status?: number; body?: object }>) {
    const offsets: number[] = [];
    const deps = fakeWeb({}).deps;
    deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      // Only the site's own search is answered: every page goes to the same URL.
      if (String(input) !== WD) return new Response("not found", { status: 404 });
      const offset = JSON.parse(String(init?.body)).offset as number;
      offsets.push(offset);
      const page = pages[offset] ?? { status: 404 };
      return new Response(JSON.stringify(page.body ?? {}), {
        status: page.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return { deps, offsets };
  }
  const wdPage = (from: number, count: number, total?: number) => ({
    body: {
      jobPostings: Array.from({ length: count }, (_, i) => wdPosting(from + i)),
      ...(total === undefined ? {} : { total }),
    },
  });

  it("reads Workday's next pages by offset while each page is full", async () => {
    const { deps, offsets } = workdaySearch({
      0: wdPage(0, 20),
      20: wdPage(20, 20),
      40: wdPage(40, 3),
    });
    const list = await listBoard(deps, board, NOW);
    expect([list.length, offsets]).toEqual([43, [0, 20, 40]]);
  });

  it("stops at Workday's first-page total, which later pages don't repeat", async () => {
    const { deps, offsets } = workdaySearch({ 0: wdPage(0, 20, 40), 20: wdPage(20, 20, 0) });
    await listBoard(deps, board, NOW);
    expect(offsets).toEqual([0, 20]);
  });

  it("reads at most 10 Workday pages", async () => {
    const pages: Record<number, ReturnType<typeof wdPage>> = {};
    for (let n = 0; n <= 11; n++) pages[n * 20] = wdPage(n * 20, 20);
    const { deps, offsets } = workdaySearch(pages);
    const list = await listBoard(deps, board, NOW);
    expect([list.length, offsets.length]).toEqual([200, 10]);
  });

  it("keeps the pages read when a later Workday page fails", async () => {
    const { deps, offsets } = workdaySearch({ 0: wdPage(0, 20), 20: { status: 503 } });
    const list = await listBoard(deps, board, NOW);
    expect([list.length, offsets]).toEqual([20, [0, 20]]);
  });

  it("reads a first page whose count is null, and pages past a count of 0 beside postings", async () => {
    const { deps, asked } = fakeWeb({
      [SR]: { body: { ...srPage(0, 100).body, totalFound: 0 } },
      [`${SR}&offset=100`]: { body: { ...srPage(100, 2).body, totalFound: null } },
    });
    const list = await listBoard(deps, { ats: "smartrecruiters", board: "Acme" });
    expect([list.length, asked.length]).toEqual([102, 2]);
  });

  it("still fails the board when Workday's first page fails", async () => {
    const { deps } = workdaySearch({ 0: { status: 503 } });
    await expect(listBoard(deps, board, NOW)).rejects.toThrow(
      new BoardUnavailable("the board answered 503", 503),
    );
  });

  it("names each Workday posting's details by its site and checked job path", async () => {
    const { deps } = workdaySearch({ 0: wdPage(0, 1) });
    const [p] = await listBoard(deps, board, NOW);
    expect(p?.detail).toEqual({
      kind: "workday",
      host: "initech.wd5.myworkdayjobs.com",
      tenant: "initech",
      site: "Careers",
      path: "job/Remote/Engineer_R-1000",
    });
  });
});

describe("listBoard with firstPageOnly (discovery's check, NS-374 item 30)", () => {
  it("reads one SmartRecruiters page even when it is full", async () => {
    const content = Array.from({ length: 100 }, (_, i) => ({
      id: String(744000000000000 + i),
      name: `Engineer ${i}`,
    }));
    const { deps, asked } = fakeWeb({ [SR]: { body: { content } } });
    await listBoard(deps, { ats: "smartrecruiters", board: "Acme" }, new Date(), {
      firstPageOnly: true,
    });
    expect(asked).toEqual([SR]);
  });
});

describe("listBoardRead says whether a read was the board's whole list (NS-426)", () => {
  const srPosting = (n: number) => ({ id: String(744000000000000 + n), name: `Engineer ${n}` });
  const srPage = (from: number, count: number) => ({
    body: { content: Array.from({ length: count }, (_, i) => srPosting(from + i)) },
  });
  const gh = (jobs: unknown[]) => fakeWeb({ [GH]: { body: { jobs } } }).deps;
  const ghJob = (id: number) => ({ id, title: `Engineer ${id}` });

  it("calls a board read in full, with nothing dropped, complete", async () => {
    const read = await listBoardRead(gh([ghJob(1), ghJob(2)]), {
      ats: "greenhouse",
      board: "globex",
    });
    expect([read.postings.length, read.complete, read.dropped]).toEqual([2, true, 0]);
  });

  it("counts a posting that doesn't match its shape as dropped, and the read as incomplete", async () => {
    const read = await listBoardRead(gh([ghJob(1), { id: "not-a-number" }]), {
      ats: "greenhouse",
      board: "globex",
    });
    expect([read.postings.length, read.complete, read.dropped]).toEqual([1, false, 1]);
  });

  it("never calls an empty listing complete", async () => {
    const read = await listBoardRead(gh([]), { ats: "greenhouse", board: "globex" });
    expect(read.complete).toBe(false);
  });

  it("calls a listing that ended on a short page before the board's own total incomplete", async () => {
    const { deps } = fakeWeb({
      [SR]: { body: { content: srPage(0, 100).body.content, totalFound: 300 } },
      [`${SR}&offset=100`]: srPage(100, 40),
    });
    const read = await listBoardRead(deps, { ats: "smartrecruiters", board: "Acme" });
    expect([read.postings.length, read.complete]).toEqual([140, false]);
  });

  it("calls a listing whose later page failed incomplete", async () => {
    const { deps } = fakeWeb({
      [SR]: srPage(0, 100),
      [`${SR}&offset=100`]: { status: 503, body: "busy" },
    });
    const read = await listBoardRead(deps, { ats: "smartrecruiters", board: "Acme" });
    expect([read.postings.length, read.complete]).toEqual([100, false]);
  });

  it("calls a listing stopped by the page cap incomplete", async () => {
    const pages: Record<string, Page> = { [SR]: srPage(0, 100) };
    for (let n = 1; n <= 11; n++) pages[`${SR}&offset=${n * 100}`] = srPage(n * 100, 100);
    const read = await listBoardRead(fakeWeb(pages).deps, {
      ats: "smartrecruiters",
      board: "Acme",
    });
    expect(read.complete).toBe(false);
  });

  it("calls a full first page read alone incomplete", async () => {
    const read = await listBoardRead(
      fakeWeb({ [SR]: srPage(0, 100) }).deps,
      { ats: "smartrecruiters", board: "Acme" },
      new Date(),
      { firstPageOnly: true },
    );
    expect(read.complete).toBe(false);
  });

  it("calls a listing that ended on a short page complete", async () => {
    const read = await listBoardRead(
      fakeWeb({ [SR]: srPage(0, 100), [`${SR}&offset=100`]: srPage(100, 3) }).deps,
      { ats: "smartrecruiters", board: "Acme" },
    );
    expect([read.postings.length, read.complete]).toEqual([103, true]);
  });
});

describe("postingPrefix (NS-426)", () => {
  it("starts every link the board's listing builds, and is null for HN and feeds", () => {
    expect([
      postingPrefix({ ats: "greenhouse", board: "globex" }),
      postingPrefix({ ats: "lever", board: "initech" }),
      postingPrefix({ ats: "ashby", board: "acme" }),
      postingPrefix({ ats: "smartrecruiters", board: "Acme" }),
      postingPrefix({ ats: "workable", board: "acme" }),
      postingPrefix({ ats: "workday", board: "acme.wd5/External" }),
      postingPrefix({ ats: "hn_hiring", board: "whoishiring" }),
      postingPrefix({ ats: "feed", board: "https://jobs.example.com/feed.xml" }),
    ]).toEqual([
      "https://boards.greenhouse.io/globex/jobs/",
      "https://jobs.lever.co/initech/",
      "https://jobs.ashbyhq.com/acme/",
      "https://jobs.smartrecruiters.com/Acme/",
      "https://apply.workable.com/acme/j/",
      "https://acme.wd5.myworkdayjobs.com/External/job/",
      null,
      null,
    ]);
  });
});
