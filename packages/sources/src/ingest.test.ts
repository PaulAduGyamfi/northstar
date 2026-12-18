import type { DedupeCandidate, JobFields, JobSourceInput, SaveResult } from "@northstar/db";
import type { CallRecord, LlmGateway, LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { findDuplicate, samePlace, similarity } from "./dedupe.js";
import { emptyFields } from "./extraction.js";
import { type IngestDeps, ingestText, ingestUrl, storeProviderPosting } from "./ingest.js";
import { jobExtractRoute } from "./job-extract-route.js";
import type { JobExtract } from "./job-extract-schema.js";
import { fakeWeb, type Page } from "./test/fake-web.js";

// Synthetic postings only (invented companies, .example hosts).
const GH_API =
  "https://boards-api.greenhouse.io/v1/boards/globex/jobs/4012345?pay_transparency=true";
const GH_URL = "https://boards.greenhouse.io/globex/jobs/4012345";
const DESCRIPTION =
  "Globex is hiring a backend engineer to build payment APIs and the ledger services that move money between accounts every day.";
const ghPosting = {
  id: 4012345,
  title: "Backend Engineer",
  company_name: "Globex",
  absolute_url: GH_URL,
  location: { name: "Remote - US" },
  content: `&lt;p&gt;${DESCRIPTION}&lt;/p&gt;`,
};
const careersPage = (title = "Backend Engineer") =>
  `<html><head><script type="application/ld+json">${JSON.stringify({
    "@type": "JobPosting",
    title,
    hiringOrganization: { name: "Globex" },
    jobLocation: { address: { addressLocality: "Remote - US", addressCountry: "United States" } },
    description: `<p>${DESCRIPTION}</p>`,
  })}</script></head></html>`;

const record: CallRecord = {
  route: "job-extract",
  promptId: "job-extract",
  promptVersion: 1,
  modelRequested: "claude-opus-5-5",
  modelServed: "claude-opus-5-5",
  effort: "low",
  inputTokens: 2000,
  outputTokens: 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 2000,
  costUsd: 0.01,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};

// An in-memory store with the database's rules: same URL or ATS posting is unchanged; mergeInto
// adds a source; otherwise a new job.
function memoryStore() {
  const jobs: (DedupeCandidate & { fields: JobFields })[] = [];
  const saves: { fields: JobFields; source: JobSourceInput; mergeInto: string | null }[] = [];
  return {
    jobs,
    saves,
    candidates: async () => jobs.map(({ fields: _f, ...c }) => ({ ...c, sources: [...c.sources] })),
    save: async (input: {
      fields: JobFields;
      source: JobSourceInput;
      mergeInto: string | null;
    }): Promise<SaveResult> => {
      saves.push(input);
      const { source } = input;
      const same = jobs.find((j) =>
        j.sources.some(
          (s) =>
            s.url === source.url ||
            (source.atsPostingId !== null &&
              s.ats === source.ats &&
              s.atsPostingId === source.atsPostingId),
        ),
      );
      if (same) return { status: "unchanged", jobId: same.jobId };
      const entry = { url: source.url, ats: source.ats, atsPostingId: source.atsPostingId };
      const target = jobs.find((j) => j.jobId === input.mergeInto);
      if (target) {
        target.sources.push(entry);
        return { status: "merged", jobId: target.jobId };
      }
      const jobId = `job-${jobs.length + 1}`;
      const f = input.fields;
      jobs.push({
        jobId,
        company: f.company,
        title: f.title,
        location: f.location,
        description: f.description,
        sources: [entry],
        fields: f,
      });
      return { status: "created", jobId };
    },
  };
}

function setup(pages: Record<string, Page>, answer?: LlmOutcome<JobExtract>) {
  const web = fakeWeb(pages, ["intranet.example"]);
  const store = memoryStore();
  const calls: unknown[] = [];
  const gateway = {
    call: (async (_route: unknown, input: unknown) => {
      calls.push(input);
      if (!answer) throw new Error("no model call expected");
      return answer;
    }) as LlmGateway["call"],
  };
  const deps: IngestDeps = {
    ...web.deps,
    now: () => new Date("2026-11-25T12:00:00Z"),
    gateway,
    route: jobExtractRoute(),
    store,
  };
  return { deps, store, asked: web.asked, calls };
}

const ok = (output: Partial<JobExtract>): LlmOutcome<JobExtract> => ({
  kind: "Ok",
  record,
  output: {
    isJobPosting: true,
    title: null,
    company: null,
    location: null,
    remote: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryPeriod: null,
    seniority: null,
    requirements: [],
    niceToHaves: [],
    postedText: null,
    ...output,
  },
});

describe("a pasted Oracle Candidate Experience posting", () => {
  const shell = "/hcmUI/CandidateExperience/en/sites/";
  const amex = "https://careers.americanexpress.com/en/sites/CX_1/job/1001";
  const jpmc = `https://jpmc.fa.oraclecloud.com${shell}CX_1001/job/1001`;
  const api = (host: string, site: string) =>
    `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?onlyData=true&finder=ById;Id=1001,siteNumber=${site}`;
  const posting = {
    Id: "1001",
    Title: "Accounts Assistant",
    PrimaryLocation: "Austin, TX",
    WorkplaceType: "Hybrid",
    ExternalDescriptionStr: "<p>Join the team.</p>",
    ExternalQualificationsStr: "<p>Two years of experience.</p>",
    ExternalPostedStartDate: "2026-11-22T12:00:00Z",
    InternalQualificationsStr: "Internal text",
    ApplyUrl: "https://elsewhere.example.com/",
  };
  it.each([
    [amex, "egug.fa.us2.oraclecloud.com", "CX_1", "American Express"],
    [jpmc, "jpmc.fa.oraclecloud.com", "CX_1001", "JPMorgan Chase"],
  ])(
    "reads the public details once for %s and retains its source for approval",
    async (link, host, site, company) => {
      const endpoint = api(host, site);
      const { deps, asked, calls, store } = setup({
        [endpoint]: { body: { items: [posting], hasMore: false } },
      });
      const url = `${link}?utm_source=newsletter`;
      expect(await ingestUrl(deps, url)).toMatchObject({ status: "created", method: "ats_api" });
      expect(await ingestUrl(deps, link)).toMatchObject({ status: "unchanged" });
      expect(asked).toEqual([endpoint]);
      expect(calls).toEqual([]);
      expect(store.saves[0]?.source).toEqual({
        method: "ats_api",
        ats: null,
        atsPostingId: null,
        url: link,
      });
      expect(store.saves[0]?.fields).toMatchObject({
        title: posting.Title,
        company,
        location: posting.PrimaryLocation,
        remote: "hybrid",
        postedAt: new Date(posting.ExternalPostedStartDate),
        description: "Join the team.\n\nTwo years of experience.",
        applyUrl: `https://${host}${shell}${site}/job/1001`,
      });
    },
  );

  it("reads any other Oracle site's posting the same way and leaves its company for Paul", async () => {
    const host = "initech.fa.us2.oraclecloud.com";
    const link = `https://${host}${shell}jobsearch/job/1001`;
    const endpoint = api(host, "jobsearch");
    const { deps, asked, calls, store } = setup({
      [endpoint]: { body: { items: [posting], hasMore: false } },
    });
    expect(await ingestUrl(deps, link)).toMatchObject({
      status: "created",
      method: "ats_api",
      missing: ["company"],
    });
    expect(asked).toEqual([endpoint]);
    expect(calls).toEqual([]);
    expect(store.saves[0]?.fields).toMatchObject({ title: posting.Title, company: null });
  });

  it("keeps one job across Oracle and branded links after the description changes", async () => {
    const host = "egug.fa.us2.oraclecloud.com";
    const direct = `https://${host}${shell}CX_1/job/1001`;
    const { deps, store } = setup({
      [api(host, "CX_1")]: { body: { items: [posting], hasMore: false } },
    });
    const first = await ingestUrl(deps, amex);
    const saved = store.jobs[0];
    if (!saved || first.status !== "created") throw new Error("missing job");
    saved.description = "An older version of the position description.";
    expect(await ingestUrl(deps, `${direct}/apply/email?language=en`)).toMatchObject({
      status: "merged",
      jobId: first.jobId,
    });
    expect(store.jobs).toHaveLength(1);
    expect(saved.sources.map((s) => s.url)).toEqual([amex, `${direct}/apply/email?language=en`]);
  });

  it("refuses credential-bearing links before they can become valid posting sources", async () => {
    const { deps, asked, calls, store } = setup({});
    const link = amex.replace("careers.", `user${"@"}careers.`);
    expect((await ingestUrl(deps, link)).status).toBe("refused");
    expect((await ingestText(deps, link, "Sample job")).status).toBe("refused");
    expect([asked, calls, store.saves]).toEqual([[], [], []]);
  });

  it("never follows a redirect or substitutes another, ambiguous, or closed posting", async () => {
    const endpoint = api("jpmc.fa.oraclecloud.com", "CX_1001");
    for (const response of [
      { status: 302, location: "https://elsewhere.example.com/" },
      { body: { items: [{ ...posting, Id: "1002" }], hasMore: false } },
      { body: { items: [posting, posting], hasMore: false } },
      { body: { items: [posting], hasMore: true } },
      { body: { items: [{ ...posting, ExternalPostedEndDate: "2026-10-01" }], hasMore: false } },
    ]) {
      const { deps, asked, calls, store } = setup({ [endpoint]: response });
      expect((await ingestUrl(deps, jpmc)).status).toBe("failed");
      expect(asked).toEqual([endpoint]);
      expect([calls, store.saves]).toEqual([[], []]);
    }
  });
});

describe("ingestUrl", () => {
  it("reads a Greenhouse link through its API, with no model call", async () => {
    const { deps, store, calls } = setup({ [GH_API]: { body: ghPosting } });
    const r = await ingestUrl(deps, `${GH_URL}?gh_src=newsletter`);
    expect(r).toMatchObject({ status: "created", method: "ats_api", missing: [] });
    expect(store.saves[0]?.source).toEqual({
      url: GH_URL,
      method: "ats_api",
      ats: "greenhouse",
      atsPostingId: "4012345",
    });
    expect(calls).toEqual([]);
  });

  it("does not read an ambiguous branded posting through the generic fallback", async () => {
    const url = "https://www.mongodb.com/careers/jobs/123?gh_jid=456";
    const { deps, store, asked, calls } = setup({ [url]: { body: careersPage() } });
    expect((await ingestUrl(deps, url)).status).toBe("refused");
    expect([asked, calls, store.saves]).toEqual([[], [], []]);
  });

  it("only imports a branded Greenhouse job when the official board verifies its ID", async () => {
    const url = "https://www.databricks.com/company/careers/teams/example-role-4012345";
    const api = GH_API.replace("globex", "databricks");
    for (const id of [4012345, 123]) {
      const { deps, store, asked, calls } = setup({
        [api]: { body: { ...ghPosting, absolute_url: url, id } },
        [url]: { body: careersPage() },
      });
      const matches = id === ghPosting.id;
      expect((await ingestUrl(deps, url)).status).toBe(matches ? "created" : "failed");
      expect(asked).toEqual([api]);
      expect(calls).toEqual([]);
      expect(store.saves).toHaveLength(matches ? 1 : 0);
      if (matches)
        expect(store.saves[0]?.source).toMatchObject({
          url,
          ats: "greenhouse",
          atsPostingId: String(id),
        });
    }
  });

  it("a pasted SmartRecruiters link is read from its page but stored with its ATS posting id", async () => {
    const url = "https://jobs.smartrecruiters.com/Acme/744000012345678-site-reliability-engineer";
    const { deps, store, asked } = setup({ [url]: { body: careersPage() } });
    expect(await ingestUrl(deps, url)).toMatchObject({ status: "created", method: "jsonld" });
    expect(store.saves[0]?.source).toEqual({
      url,
      method: "jsonld",
      ats: "smartrecruiters",
      atsPostingId: "744000012345678",
    });
    // No API client for it: only the page itself was asked for.
    expect(asked).toEqual([url]);
  });

  it("reads a careers page's JSON-LD with no model call", async () => {
    const url = "https://globex.example/careers/backend";
    const { deps, calls } = setup({ [url]: { body: careersPage() } });
    expect(await ingestUrl(deps, url)).toMatchObject({ status: "created", method: "jsonld" });
    expect(calls).toEqual([]);
  });

  it("falls back to the model for a page with no structure, dropping what the page lacks", async () => {
    const url = "https://initech.example/jobs/platform";
    const { deps, store } = setup(
      { [url]: { body: "<h1>Platform Engineer</h1><p>Initech, Austin TX</p>" } },
      ok({ title: "Platform Engineer", company: "Initech", seniority: "Senior" }),
    );
    const r = await ingestUrl(deps, url);
    expect(r).toMatchObject({
      status: "created",
      method: "model",
      dropped: ["seniority"],
      missing: [],
    });
    expect(store.saves[0]?.fields).toMatchObject({
      title: "Platform Engineer",
      company: "Initech",
      seniority: null,
    });
  });

  it("stores a draft naming what's missing when the model can't find a title or company", async () => {
    const url = "https://careers.example/job/77";
    const { deps } = setup(
      { [url]: { body: "<p>Senior Data Scientist</p>" } },
      ok({ title: "Senior Data Scientist" }),
    );
    expect(await ingestUrl(deps, url)).toMatchObject({ status: "created", missing: ["company"] });
  });

  it("stores an empty draft when the model refuses, never a silent drop", async () => {
    const url = "https://careers.example/job/78";
    const { deps, store } = setup(
      { [url]: { body: "<p>Some posting</p>" } },
      { kind: "Refused", category: null, record },
    );
    expect(await ingestUrl(deps, url)).toMatchObject({
      status: "created",
      missing: ["title", "company"],
    });
    expect(store.saves[0]?.fields.title).toBeNull();
  });

  it("stores nothing for a page the model says isn't one job", async () => {
    const url = "https://vandelay.example/careers";
    const { deps, store } = setup(
      { [url]: { body: "<ul><li>Many jobs</li></ul>" } },
      ok({ isJobPosting: false }),
    );
    expect(await ingestUrl(deps, url)).toEqual({ status: "not_a_job", record });
    expect(store.saves).toEqual([]);
  });

  it("sends the model a page that lists other jobs first from its own job's heading on", async () => {
    const url = "https://vandelay.example/careers/jobs/42-backend-engineer";
    const body = `<title>Backend Engineer — Vandelay Careers</title><ul><li>Store Manager</li></ul><h2>Backend Engineer</h2><p>${DESCRIPTION.repeat(5)}</p>`;
    const { deps, calls } = setup({ [url]: { body } }, ok({ isJobPosting: false }));
    await ingestUrl(deps, url);
    expect(calls).toEqual([
      {
        url,
        text: `Backend Engineer — Vandelay Careers\n\nBackend Engineer\n${DESCRIPTION.repeat(5)}`,
      },
    ]);
  });

  it("stores a page that lists other jobs first with its job's text only", async () => {
    const url = "https://vandelay.example/careers/jobs/43-backend-engineer";
    const body = `<title>Backend Engineer — Vandelay Careers</title><ul><li>Store Manager</li></ul><h2>Backend Engineer</h2><p>${DESCRIPTION.repeat(5)}</p>`;
    const { deps, store } = setup(
      { [url]: { body } },
      ok({ title: "Backend Engineer", company: "Vandelay" }),
    );
    await ingestUrl(deps, url);
    expect(store.saves[0]?.fields.description).toBe(
      `Backend Engineer — Vandelay Careers\n\nBackend Engineer\n${DESCRIPTION.repeat(5)}`,
    );
  });

  it("falls through to the page when the ATS API is too big to read", async () => {
    const id = "7d2e9f30-aaaa-4bbb-8ccc-ddddeeeeffff";
    const url = `https://jobs.ashbyhq.com/globex/${id}`;
    const { deps, store } = setup({
      "https://api.ashbyhq.com/posting-api/job-board/globex?includeCompensation=true": {
        contentLength: String(3 * 1024 * 1024),
        body: "{}",
      },
      [url]: { body: careersPage() },
    });
    expect(await ingestUrl(deps, url)).toMatchObject({ status: "created", method: "jsonld" });
    expect(store.saves[0]?.source).toMatchObject({ ats: "ashby", atsPostingId: id });
    expect(store.saves[0]?.fields.applyUrl).toBe(`${url}/application`);
  });

  it("refuses LinkedIn, Indeed, Glassdoor, YC and Work at a Startup links without any network call", async () => {
    const { deps, asked } = setup({});
    for (const url of [
      "https://www.linkedin.com/jobs/view/1",
      "https://www.indeed.com/viewjob?jk=1",
      "https://www.glassdoor.co.uk/job-listing/x",
      "https://lnkd.in/abc123",
      "https://www.ycombinator.com/companies/globex/jobs/abc123-backend-engineer",
      "https://ycombinator.com/jobs",
      "https://www.workatastartup.com/jobs/12345",
    ]) {
      expect((await ingestUrl(deps, url)).status).toBe("refused");
    }
    expect(asked).toEqual([]);
  });

  it("tells Paul to save a Work at a Startup posting himself and use jobs add --text (NS-288)", async () => {
    const { deps } = setup({});
    expect(await ingestUrl(deps, "https://www.workatastartup.com/jobs/12345")).toEqual({
      status: "refused",
      reason:
        "www.workatastartup.com doesn't allow automated reading; save the description to a file and use jobs add --text",
    });
  });

  it("refuses a link to a private address with the fetcher's reason", async () => {
    const { deps } = setup({});
    expect(await ingestUrl(deps, "https://intranet.example/jobs/1")).toEqual({
      status: "refused",
      reason: "intranet.example resolves to a private or local address",
    });
  });

  it("adding the same link twice fetches nothing the second time and changes nothing", async () => {
    const { deps, store, asked } = setup({ [GH_API]: { body: ghPosting } });
    const first = await ingestUrl(deps, GH_URL);
    const before = asked.length;
    const second = await ingestUrl(deps, GH_URL);
    expect(second).toMatchObject({
      status: "unchanged",
      jobId: first.status === "created" ? first.jobId : "",
    });
    expect(asked.length).toBe(before);
    expect(store.jobs).toHaveLength(1);
  });

  it("the same role from Greenhouse and the company's careers page is one job with two sources", async () => {
    const careers = "https://globex.example/careers/backend";
    const { deps, store } = setup({
      [GH_API]: { body: ghPosting },
      [careers]: { body: careersPage() },
    });
    await ingestUrl(deps, GH_URL);
    expect(await ingestUrl(deps, careers)).toMatchObject({ status: "merged" });
    expect(store.jobs).toHaveLength(1);
    expect(store.jobs[0]?.sources).toHaveLength(2);
  });

  it("a different role at the same company stays its own job", async () => {
    const careers = "https://globex.example/careers/data";
    const { deps, store } = setup({
      [GH_API]: { body: ghPosting },
      [careers]: { body: careersPage("Data Engineer") },
    });
    await ingestUrl(deps, GH_URL);
    expect((await ingestUrl(deps, careers)).status).toBe("created");
    expect(store.jobs).toHaveLength(2);
  });
});

describe("apply links", () => {
  const ld = (url: string) =>
    `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "Backend Engineer",
      hiringOrganization: { name: "Globex" },
      url,
    })}</script>`;

  it("resolves a relative apply link against the page", async () => {
    const page = "https://globex.example/careers/backend";
    const { deps, store } = setup({ [page]: { body: ld("/careers/backend/apply") } });
    await ingestUrl(deps, page);
    expect(store.saves[0]?.fields.applyUrl).toBe("https://globex.example/careers/backend/apply");
  });

  it("drops a javascript: apply link instead of failing the whole job", async () => {
    const page = "https://globex.example/careers/evil";
    const { deps, store } = setup({ [page]: { body: ld("javascript:alert(1)") } });
    expect((await ingestUrl(deps, page)).status).toBe("created");
    expect(store.saves[0]?.fields.applyUrl).toBeNull();
  });
});

describe("ingestText", () => {
  it("reads a saved LinkedIn description through the model and keeps the link it came from", async () => {
    const text = "Backend Engineer\nGlobex\nRemote - US";
    const { deps, store, asked } = setup({}, ok({ title: "Backend Engineer", company: "Globex" }));
    const r = await ingestText(deps, "https://www.linkedin.com/jobs/view/123?trk=x", text);
    expect(r).toMatchObject({ status: "created", method: "text" });
    expect(store.saves[0]?.source.url).toBe("https://www.linkedin.com/jobs/view/123");
    expect(asked).toEqual([]);
  });

  it("still takes a Work at a Startup posting Paul saved himself, fetching nothing (NS-288)", async () => {
    const text = "Backend Engineer\nGlobex\nRemote - US";
    const { deps, store, asked } = setup({}, ok({ title: "Backend Engineer", company: "Globex" }));
    const r = await ingestText(deps, "https://www.workatastartup.com/jobs/12345", text);
    expect([r.status, store.saves[0]?.source.url, asked]).toEqual([
      "created",
      "https://www.workatastartup.com/jobs/12345",
      [],
    ]);
  });
});

describe("findDuplicate", () => {
  const fields = {
    ...emptyFields(),
    title: "Backend Engineer",
    company: "Globex Inc.",
    location: "Remote - US",
    description: DESCRIPTION,
  };
  const existing: DedupeCandidate[] = [
    {
      jobId: "j1",
      company: "Globex",
      title: "Backend Engineer",
      location: "Remote - US",
      description: DESCRIPTION,
      sources: [{ url: GH_URL, ats: "greenhouse", atsPostingId: "4012345" }],
    },
  ];
  const source = (url: string): JobSourceInput => ({
    url,
    method: "jsonld",
    ats: null,
    atsPostingId: null,
  });

  it("matches the same company, title and location with a description over the threshold", () => {
    expect(findDuplicate(existing, fields, source("https://globex.example/x"))).toEqual({
      jobId: "j1",
      by: "content",
    });
  });

  it("keeps separate Oracle tenants, sites and requisitions apart even with identical text", () => {
    const url = "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1";
    const job = { ...fields, jobId: "j1", sources: [source(url)] };
    for (const other of [url.replace("egug.", "other."), url.replace("CX_1", "CX_2"), `${url}2`])
      expect(findDuplicate([job], fields, source(other))).toBeNull();
    const branded = "https://careers.americanexpress.com/en/sites/CX_1/job/1";
    expect(findDuplicate([job], emptyFields(), source(branded))).toEqual({
      jobId: "j1",
      by: "url",
    });
  });

  it("doesn't match on content when the description differs", () => {
    const other = {
      ...fields,
      description:
        "A completely different role writing marketing copy for our blog and social channels.",
    };
    expect(findDuplicate(existing, other, source("https://globex.example/x"))).toBeNull();
  });

  it("never matches on content when a part is missing", () => {
    expect(
      findDuplicate(existing, { ...fields, description: null }, source("https://globex.example/x")),
    ).toBeNull();
  });

  it("does not merge by text with an unknown location or distinct same-board ID", () => {
    const other = source("https://example.org/another");
    expect(findDuplicate(existing, { ...fields, location: null }, other)).toBeNull();
    expect(
      findDuplicate(existing, fields, { ...other, ats: "greenhouse", atsPostingId: "4012346" }),
    ).toBeNull();
  });

  it("matches the same ATS posting first, whatever the content", () => {
    const s: JobSourceInput = {
      url: "https://other.example/x",
      method: "ats_api",
      ats: "greenhouse",
      atsPostingId: "4012345",
    };
    expect(findDuplicate(existing, { ...emptyFields() }, s)).toEqual({
      jobId: "j1",
      by: "ats_posting",
    });
  });
});

describe("samePlace", () => {
  it("treats a longer spelling of the same place, or a missing one, as the same", () => {
    expect(samePlace("San Francisco, CA", "San Francisco, CA, US")).toBe(true);
    expect(samePlace(null, "Austin, TX")).toBe(true);
  });

  it("keeps different places apart", () => {
    expect(samePlace("Austin, TX", "Dallas, TX")).toBe(false);
  });
});

describe("similarity", () => {
  it("is 1 for the same text and 0 for nothing shared", () => {
    expect(similarity(DESCRIPTION, DESCRIPTION)).toBe(1);
    expect(similarity(DESCRIPTION, "entirely unrelated words here now")).toBe(0);
  });
});

describe("automatic company discovery (NS-317)", () => {
  const withBoardLink = {
    ...ghPosting,
    content: `&lt;p&gt;${DESCRIPTION} Our sister team hires at https://jobs.lever.co/initech.&lt;/p&gt;`,
  };

  it("hands the boards a saved posting names to discovery: its own board and any it links", async () => {
    const { deps } = setup({ [GH_API]: { body: withBoardLink } });
    const found: string[] = [];
    deps.discover = async (boards) => {
      found.push(...boards.map((b) => `${b.ats}:${b.board}`));
    };
    await ingestUrl(deps, GH_URL);
    expect(found).toEqual(["greenhouse:globex", "lever:initech"]);
  });

  it("still saves the posting when discovery fails", async () => {
    const { deps, store } = setup({ [GH_API]: { body: withBoardLink } });
    deps.discover = async () => {
      throw new Error("database down");
    };
    expect(await ingestUrl(deps, GH_URL)).toMatchObject({ status: "created" });
    expect(store.jobs).toHaveLength(1);
  });

  it("hands discovery the boards a posting merged into a saved job names", async () => {
    const careers = "https://globex.example/careers/backend";
    const page = careersPage().replace(
      `${DESCRIPTION}</p>`,
      `${DESCRIPTION} Our sister team hires at https://jobs.lever.co/initech.</p>`,
    );
    const { deps } = setup({ [GH_API]: { body: withBoardLink }, [careers]: { body: page } });
    await ingestUrl(deps, GH_URL);
    const found: string[] = [];
    deps.discover = async (boards) => {
      found.push(...boards.map((b) => `${b.ats}:${b.board}`));
    };
    expect(await ingestUrl(deps, careers)).toMatchObject({ status: "merged" });
    expect(found).toEqual(["lever:initech"]);
  });

  it("asks nothing of discovery for a posting already stored", async () => {
    const { deps } = setup({ [GH_API]: { body: withBoardLink } });
    let calls = 0;
    deps.discover = async () => {
      calls += 1;
    };
    await ingestUrl(deps, GH_URL);
    await ingestUrl(deps, GH_URL);
    expect(calls).toBe(1);
  });
});

describe("provider postings never reach discovery (NS-515, the provider's terms §9.7)", () => {
  // A provider posting whose own URL is an ATS board's and whose text links two more boards.
  const posting = {
    provider: "fantastic_jobs" as const,
    providerPostingId: "fj-5001",
    url: "https://boards.greenhouse.io/globex/jobs/4012399#apply",
    fields: {
      ...emptyFields(),
      title: "Backend Engineer",
      company: "Globex",
      description: `${DESCRIPTION} See https://jobs.lever.co/initech and https://jobs.ashbyhq.com/hooli.`,
      applyUrl: "https://jobs.lever.co/initech/0a0a0a0a-0000-4000-8000-000000000001/apply",
    },
  };

  it("saves the posting with its provider and posting id and never calls discovery", async () => {
    const { deps, store } = setup({});
    let discovered = 0;
    // The caller's whole IngestDeps, discover port included: it must be dropped.
    deps.discover = async () => {
      discovered += 1;
    };
    const result = await storeProviderPosting(deps, [], posting);
    expect(
      result.status === "created" ? [result.status, result.jobId, result.method] : result,
    ).toEqual(["created", "job-1", "provider"]);
    expect(discovered).toBe(0);
    expect(store.saves.map((s) => s.source)).toEqual([
      {
        url: "https://boards.greenhouse.io/globex/jobs/4012399",
        method: "provider",
        ats: null,
        atsPostingId: null,
        provider: "fantastic_jobs",
        providerPostingId: "fj-5001",
      },
    ]);
  });

  it("refuses a provider posting whose link isn't https, storing nothing", async () => {
    const { deps, store } = setup({});
    expect(
      await storeProviderPosting(deps, [], { ...posting, url: "http://careers.example.com/1" }),
    ).toEqual({ status: "refused", reason: "not_https" });
    expect(store.saves).toHaveLength(0);
  });

  it("refuses a provider posting id the database wouldn't take, storing nothing", async () => {
    const { deps, store } = setup({});
    expect(
      await storeProviderPosting(deps, [], { ...posting, providerPostingId: "fj 5001; drop" }),
    ).toEqual({ status: "refused", reason: "bad_posting_id" });
    expect(store.saves).toHaveLength(0);
  });
});
