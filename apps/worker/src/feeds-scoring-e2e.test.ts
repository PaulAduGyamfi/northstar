import { addWatch, type Db, fitSchema, schema } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import type { CandidateId } from "@northstar/domain";
import type { FetchDeps } from "@northstar/sources";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type BoardPollPass, createBoardPollActivities } from "./activities/board-poll.js";
import { seedCandidate } from "./test/loop-harness.js";
import { boardPollPorts } from "./wiring.js";

// Feeds and Hacker News postings through scoring (#794 item 39, part 2): the worker's own board
// poll pass, as `boardPollPorts` binds it (`pollDue`, then `scorePending`, then the alert pass),
// on PGlite. An HN "Who is hiring?" watch and an RSS feed watch are read from a fake web shaped
// like HN's Algolia API and a feed. The candidate's synthetic resume (TypeScript and PostgreSQL)
// and preferences (title "Backend Engineer") come from the loop harness. Every company, person,
// id and link is invented; no test calls the network.

const FEED_URL = "https://jobs.example.com/feed.xml";
const HN_SEARCH =
  "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=20";
const THREAD_ID = "900000002";
const HN_THREAD = `https://hn.algolia.com/api/v1/items/${THREAD_ID}`;

// The postings' own time: ten minutes ago, so each is fresh enough for a fresh-job alert.
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const REQUIREMENTS =
  "<p>Requirements:</p><ul><li>Experience with TypeScript</li><li>Experience with PostgreSQL</li></ul>";

// The thread: one comment that follows HN's first-line convention, one that doesn't (a draft),
// and a reply under the first (never a posting).
function hnThread() {
  const at = Math.floor(minutesAgo(10).getTime() / 1000);
  return {
    id: Number(THREAD_ID),
    children: [
      {
        id: 1001,
        type: "comment",
        author: "someone",
        created_at_i: at,
        text: `Globex | Backend Engineer | Remote<p>${REQUIREMENTS}`,
        children: [
          { id: 1002, type: "comment", author: "replier", created_at_i: at, text: "Still open?" },
        ],
      },
      {
        id: 1003,
        type: "comment",
        author: "another",
        created_at_i: at,
        text: "We're hiring engineers in many places, email me!",
      },
    ],
  };
}
const hnSearch = () => ({
  hits: [
    {
      objectID: THREAD_ID,
      title: "Ask HN: Who is hiring? (December 2026)",
      created_at_i: Math.floor(minutesAgo(60 * 24).getTime() / 1000),
    },
  ],
});

// The feed: a "Role at Company" item, an item whose title names no company (a draft) and one
// linking to a prohibited site (never saved).
function feed() {
  const date = minutesAgo(10).toUTCString();
  const description = REQUIREMENTS.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const item = (title: string, link: string) =>
    `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>${description}</description></item>`;
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Example jobs</title>
${item("Backend Engineer at Initech", "https://careers.initech.example.com/jobs/101")}
${item("Backend Engineer", "https://careers.example.com/jobs/102")}
${item("Backend Engineer at Hooli", "https://www.linkedin.com/jobs/view/103")}
</channel></rss>`;
}

// Only HN's API and the feed answer; every host is public; requests are counted.
function fakeWeb() {
  const requests: string[] = [];
  const deps: FetchDeps = {
    resolve: async () => ["93.184.216.34"],
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      requests.push(url);
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (url === HN_SEARCH) return json(hnSearch());
      if (url === HN_THREAD) return json(hnThread());
      if (url === FEED_URL) {
        return new Response(feed(), { headers: { "content-type": "application/rss+xml" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch,
  };
  return { deps, requests };
}

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await seedCandidate(db, []);
  const watchedAt = minutesAgo(60);
  await addWatch(db, {
    candidateId,
    now: watchedAt,
    watch: {
      ats: "hn_hiring",
      board: "whoishiring",
      url: "https://news.ycombinator.com/submitted?id=whoishiring",
      tier: 1,
    },
  });
  await addWatch(db, {
    candidateId,
    now: watchedAt,
    watch: { ats: "feed", board: FEED_URL, url: FEED_URL, tier: 1 },
  });
});
afterEach(async () => {
  await close();
});

const ALERTS = { quiet: null, timeZone: "UTC", tier1InQuietHours: true };

// A pass's own answer: what it saved and what scoring did, or the whole answer when it didn't run.
function passFacts(pass: BoardPollPass) {
  return "scoring" in pass
    ? { added: pass.added, scoring: pass.scoring, scored: pass.scored }
    : pass;
}

// What the pass left: each saved job by title and company with its status, newest fit band (or
// null) and how many fresh-job alerts it got, in a fixed order.
async function saved() {
  const jobs = (await db.select().from(schema.job)).filter((j) => j.candidateId === candidateId);
  const companies = await db.select().from(schema.company);
  const scores = await db.select().from(fitSchema.fitScore);
  const alerts = (await db.select().from(schema.domainEvent)).filter(
    (e) => e.type === "job.fresh_alert",
  );
  return jobs
    .map((j) => ({
      // The posting's own link, so each row is tied to the item or comment it came from.
      url: j.url,
      title: j.title,
      company: companies.find((c) => c.id === j.companyId)?.name ?? null,
      status: j.status,
      bands: scores.filter((s) => s.jobId === j.id).map((s) => s.band),
      alerts: alerts.filter((a) => (a.payload as { jobId?: string }).jobId === j.id).length,
    }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

it("saves and scores the feed's and HN's readable postings, keeps the rest as unscored drafts, and saves no reply or prohibited link", async () => {
  const web = fakeWeb();
  const poll = createBoardPollActivities(
    boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, {}, web.deps),
  );
  const pass = await poll.pollBoards({ candidateId });
  expect(passFacts(pass)).toEqual({ added: 4, scoring: "done", scored: 2 });
  expect(await saved()).toEqual([
    {
      url: "https://careers.example.com/jobs/102",
      title: "Backend Engineer",
      company: null,
      status: "draft",
      bands: [],
      alerts: 0,
    },
    {
      url: "https://careers.initech.example.com/jobs/101",
      title: "Backend Engineer",
      company: "Initech",
      status: "ready",
      bands: ["queue"],
      alerts: 1,
    },
    {
      url: "https://news.ycombinator.com/item?id=1001",
      title: "Backend Engineer",
      company: "Globex",
      status: "ready",
      bands: ["queue"],
      alerts: 1,
    },
    {
      url: "https://news.ycombinator.com/item?id=1003",
      title: null,
      company: null,
      status: "draft",
      bands: [],
      alerts: 0,
    },
  ]);
});

it("reads nothing and scores nothing again on a second pass right after, since neither watch is due", async () => {
  const web = fakeWeb();
  const poll = createBoardPollActivities(
    boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, {}, web.deps),
  );
  await poll.pollBoards({ candidateId });
  const first = await saved();
  const reads = web.requests.length;
  const second = await poll.pollBoards({ candidateId });
  expect({
    reads: web.requests.length - reads,
    pass: passFacts(second),
    saved: await saved(),
  }).toEqual({ reads: 0, pass: { added: 0, scoring: "done", scored: 0 }, saved: first });
});
