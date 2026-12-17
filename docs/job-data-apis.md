# Job-data APIs: options for finding more jobs

Read on 2026-12-02. Nothing was signed up for, no account was made and no API was called.

**How this was researched, and its limits.** This session's network blocked direct page
reads (theirstack.com, fantastic.jobs and developer.adzuna.com all failed to resolve), so
every fact below comes from **web search results**: search-engine snippets of vendor pages,
docs and terms, plus a few third-party reviews (marked "third party"). Several third-party
sources are competitors (JobsPipe, Bright Data, TheirStack, OpenWeb Ninja) and are biased.
**No terms page was read in full.** Before Northstar uses any of these, Paul (or an agent
with the hosts allowed) should read the linked terms page end to end. "Not found" means the
search did not show it, not that it doesn't exist.

## What Northstar needs

Northstar already reads company boards Paul names (Greenhouse, Lever, Ashby, Workday, HN,
RSS). The gap is **jobs at companies Paul hasn't named**. A good source for that:

- covers US software-engineering jobs;
- is fresh (hourly or daily) and can filter by posted date;
- gives a link to the employer's own page or ATS, so Northstar can read the posting with
  its existing ATS readers;
- allows automated, server-side use for one person's own tool;
- does not resell LinkedIn, Indeed or Glassdoor data, and isn't built on scraping a site
  whose terms forbid it (ADR-0003).

## Comparison

| Candidate | Coverage | Freshness | Cheapest fit for 1–5k jobs/month | Terms for a personal tool | Verdict |
|---|---|---|---|---|---|
| Fantastic.jobs / Active Jobs DB | Employer career sites, 54 ATSs | ATSs polled hourly | ~$1 per 1,000 jobs (RapidAPI); free trial | Not read | **Best fit, check terms** (career-site product only) |
| Adzuna | ~20 countries incl. US; aggregator | Not found | Free key (meant for evaluation) | Allows publishing with attribution | **Free second source, check terms** |
| USAJOBS | US federal jobs only | Not found | Free | Appears allowed (terms not read in full); no resale | Eligible, narrow |
| Remotive | Remote jobs only | **24 h delay** | Free | Link back and credit required | Eligible, narrow |
| Himalayas | Remote jobs only | Not found | Free, no key | Credit and link back (third party) | Eligible, narrow |
| Arbeitnow | Mostly Europe | Hourly (third party) | Free, no key | Link back asked | Eligible, wrong region |
| The Muse | Curated US listings | Not found | Free (500 req/h, more with key) | Not found | Unclear |
| LinkUp | Employer websites only | Daily | Quote only | Contract | Eligible, enterprise price |
| Techmap | Global crawl | **2-day delay** | $0.01 per 10 jobs (AWS) | AWS contract | Unclear sources |
| TheirStack | Includes LinkedIn and Indeed | Every minute (vendor) | Free 200 credits; $59 for 1,500 | Not read | **Risky** |
| Coresignal | LinkedIn-focused | Not found | ~$49 for 2,500 credits | Not read | **Not eligible** |
| JSearch (OpenWeb Ninja) | Google for Jobs | Real time | Free tier; ~$25 per 10k requests | Not found | **Not eligible** |
| Jooble | Global aggregator | Not found | Free key | Display API for websites | **Not eligible** |
| Careerjet | 70 markets | Not found | Free partner key | Affiliate display API | **Not eligible** |

## Candidates

### Fantastic.jobs / Active Jobs DB
- **Coverage:** "200k+ career sites across 54 ATS platforms" (Workday, Greenhouse, Ashby,
  Lever, iCIMS, SuccessFactors…). The same vendor also sells a separate *LinkedIn* job API;
  Northstar must never use that one. https://fantastic.jobs/api,
  https://apify.com/fantastic-jobs/career-site-job-listing-api (read 2026-12-02)
- **Freshness:** "every ATS is polled hourly"; RapidAPI has a last-7-days endpoint
  (`/active-ats-7d`). A posted-date filter field: not found.
  https://fantastic.jobs/api, https://pypi.org/project/bach-active-jobs-db/ (2026-12-02)
- **Price:** RapidAPI self-serve "from $1 per 1,000 jobs" with a free trial; direct API tiers
  $95–$750/month. https://fantastic.jobs/about, https://fantastic.jobs/api (2026-12-02)
- **Terms:** not found in search. Read RapidAPI's listing terms and fantastic.jobs' terms.
- **Fit:** job title, company, location and the employer's own ATS URL, which Northstar's
  Greenhouse/Lever/Ashby/Workday readers can then re-read and check for liveness.

### Adzuna
- **Coverage:** multi-country aggregator including the US; which boards it aggregates (and
  whether that includes Indeed) was not found. https://developer.adzuna.com/overview
- **Freshness:** cadence not found. A `max_days_old` filter: not confirmed (I couldn't read
  the docs).
- **Price:** "Every registered API user receives a free API key"; the free tier is "intended
  for evaluating the API". Limits: not found on Adzuna's pages (third parties say ~1,000
  calls/month or hundreds a day, conflicting). https://developer.adzuna.com/docs/terms_of_service
- **Terms:** users "are encouraged to publish Adzuna listings… provided they comply with the
  following attribution requirements"; "direct all queries via Adzuna"; multiple accounts for
  one person are "misuse". Whether a private, unpublished tool needs a paid licence: not found.
  https://developer.adzuna.com/docs/terms_of_service (2026-12-02)
- **Fit:** title, company, location, salary, description snippet; the link goes through
  Adzuna's own link; whether it leads straight to the ATS: not found.

### USAJOBS
- **Coverage:** US federal government jobs only. https://developer.usajobs.gov/
- **Terms:** use "only for purposes that are legal, proper and in accordance with these
  Terms"; data may not be "rented, leased, loaned, sold, traded, or redistributed to third
  parties as a standalone product or feed". Personal use appears allowed (terms not read in full).
  https://developer.usajobs.gov/guides/terms-of-use (2026-12-02)
- **Rate limit:** a guide exists but the numbers were not found.
  https://developer.usajobs.gov/guides/rate-limiting
- **Fit:** full postings and apply links, but few private-sector software jobs.

### Remotive
- Remote jobs only. "Jobs displayed are delayed by 24 hours"; users must link back and name
  Remotive "or Remotive will terminate API access"; don't send its jobs to other job sites.
  No numeric rate limit in the README ("no need to request… too frequently"); third parties
  say about 4 calls a day. https://github.com/remotive-com/remote-jobs-api,
  https://remotive.com/remote-jobs/api (2026-12-02)
- **Fit:** title, company, description, Remotive URL. The 24 h delay hurts freshness.

### Himalayas
- Remote jobs only. "A free public JSON API… No API key or authentication is required", with
  `/jobs/api` and `/jobs/api/search`. Attribution answer was cut off in search; third parties
  say credit, link back, no redistribution to other boards, drop expired jobs.
  https://himalayas.app/docs/remote-jobs-api (2026-12-02); terms at himalayas.app/terms (not read)

### Arbeitnow
- Free, no key, "some of the latest jobs in Europe"; link back asked (third party). Wrong
  region for a US search. https://www.arbeitnow.com/blog/job-board-api,
  https://arbeitnow.com/terms (2026-12-02)

### The Muse
- Curated listings. 500 requests/hour without a key, more with one (mirror of the docs).
  Terms: not found. One third party says the public API was replaced; not verified.
  https://www.themuse.com/developers/api/v2 (not read directly),
  https://apis.io/providers/themuse/ (2026-12-02)

### LinkUp
- "Indexes millions of job listings directly from more than 67,000 employer websites every
  day", so no job-board resale. Pricing is quote-based ("dependent on use case… length of
  contract"); built for enterprises and investors. https://linkup.com/data,
  https://datarade.ai/data-providers/linkup/profile (2026-12-02)

### Techmap
- "Crawls the Internet daily"; which sites it crawls: not found. API on AWS Marketplace at
  $0.01 per request (10 postings), last 3 months only; daily files with a two-day delay.
  https://aws.amazon.com/marketplace/pp/prodview-uo3hwys7qepk6 (2026-12-02)

### TheirStack (risky)
- **Coverage:** "Jobs from LinkedIn, Indeed, and ATS platforms (Lever, Workable, Greenhouse)",
  16,000+ sources. https://theirstack.com/en/comparisons/theirstack-vs-coresignal.md (2026-12-02)
- **Freshness:** "updated every minute" (vendor claim).
- **Price:** free 200 API credits/month; 1 credit per job; paid from 1,500 credits for
  $59/month. https://theirstack.com/en/blog/best-job-posting-apis (2026-12-02)
- **Terms:** section 4.3 "Authorized Uses and Restrictions" exists but its list was not
  readable. https://theirstack.com/en/docs/legal/terms-and-conditions
- **Why risky:** it resells LinkedIn and Indeed jobs. A filter to exclude those sources: not
  found. Usable only if one exists and Paul accepts it.

## Not eligible

- **JSearch (OpenWeb Ninja, RapidAPI):** its data is Google for Jobs results
  (https://apify.com/openweb-ninja/jsearch, 2026-12-02). Google's terms forbid automated
  queries without permission, and Google sued SerpApi in December 2025 for scraping its
  results (https://www.seroundtable.com/google-sues-serpapi-40631.html,
  https://parallel.ai/articles/is-scraping-google-legal, 2026-12-02; Google's own terms page
  https://policies.google.com/terms was not read). Google for Jobs likely also shows LinkedIn
  and Indeed listings (not verified here). It fails ADR-0003 whatever OpenWeb Ninja's own
  terms say (not found).
- **Coresignal:** described as focusing on LinkedIn data; a third party lists LinkedIn,
  Indeed, Glassdoor and Wellfound. https://brightdata.com/blog/web-data/best-job-apis,
  https://coresignal.com/pricing (2026-12-02)
- **Fantastic.jobs' "Advanced LinkedIn Job Search API":** LinkedIn data.
  https://apify.com/fantastic-jobs/advanced-linkedin-job-search-api (2026-12-02)
- **Jooble:** the REST API is for "webmasters of internet portals or search engines" to "post
  the results on your website", and the site terms bar "bots… or any other automatic process".
  https://in.jooble.org/api/about, https://co.jooble.org/info/terms (2026-12-02)
- **Careerjet:** an affiliate display API that requires the end user's IP and user agent on
  every call; meant for publishers, not a data feed. https://www.careerjet.im/partners/api,
  https://github.com/careerjet/careerjet-api-client-python (2026-12-02)

## Recommendation

1. **Active Jobs DB (Fantastic.jobs), career-site endpoint only.** It reads employers' own
   ATS boards hourly, which is exactly what Northstar already understands, it's cheap
   (~$1 per 1,000 jobs), and it doesn't depend on LinkedIn or Indeed. Each result's ATS link
   can go through Northstar's existing readers and liveness check. **Before deciding:** read
   its RapidAPI and fantastic.jobs terms for automated use and storage, and confirm a
   posted-date filter.
2. **Adzuna as a free fallback**, if its terms allow a private tool on the free key and it
   names its sources. Lower value: unknown sources, links through Adzuna.

For a narrow add-on, Himalayas or Remotive cost nothing for remote roles (Remotive is a day
late). Avoid TheirStack unless it can exclude LinkedIn and Indeed.

**Couldn't verify:** any vendor's full terms; Active Jobs DB's and Adzuna's date filters;
Adzuna's and The Muse's limits; OpenWeb Ninja's terms; Techmap's sources.
Fantastic.jobs' and Adzuna's terms were read in full on 2026-12-17: see
[`job-data-apis-terms.md`](job-data-apis-terms.md) (NS-478).

## Jobright (jobright.ai)

- **Public API:** not found. **Partner, affiliate or data program:** not found; the page
  https://jobright.ai/partners showed only navigation links in search. **Official integration
  path:** not found. Search found only unofficial scrapers (2026-12-02), which break its terms
  and which Northstar won't use or link to.
- **Terms of service** (https://jobright.ai/legal/service, via search, 2026-12-02), listed as
  prohibited for job seekers:
  > "scraping, harvesting, or redistributing job or employer data; using bots, automated
  > tools, or other means to improperly access or interfere with the Services."

  The employer section has similar language. A reverse-engineering clause: **not found** (the
  search showed only part of the terms; read the full page).
- **Northstar will not scrape Jobright**, use its private endpoints or reuse a logged-in
  session. That would break its terms and ADR-0003. If Paul wants Jobright jobs, he opens the
  posting himself and saves it with "Save to Northstar" or `jobs add --text`.
