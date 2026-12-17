# Job-data APIs: the terms of Fantastic.jobs and Adzuna

Read on 2026-12-17 for NS-478 (#1199, parent #1191). It follows up the comparison in
[`job-data-apis.md`](job-data-apis.md), which could only see search snippets. Nothing was signed
up for, no account was made and no API was called.

**How this was read.** Each page below was loaded in full from this session through its network
proxy, and every quote is copied from that page's text. Pages that couldn't be read are listed under
"Pages that refused". "Not stated" means the pages read don't say it.

## Summary

| Item | Fantastic.jobs (its own API) | Adzuna API |
|---|---|---|
| Store postings in our database | Allowed (§9.5(i)) | Not stated; the free key is "for evaluating" |
| Show postings to users | Allowed, full description and the original link (§9.5(ii)) | Allowed with an "Adzuna" label on each advert, and only a snippet of the description |
| Commercial use in a SaaS | Allowed on every plan, "no separate commercial licence is needed" | Needs a written licence agreement after a 14-day trial |
| Each user sees jobs for them | Allowed: "surfacing matched jobs to Your end-users" | Not stated; "resale of data" needs written agreement |
| Resale of the data itself | Forbidden as a standalone data product (§9.1, §9.2) | "resale of data" needs written agreement |
| Attribution | Only on published statistics (§9.5(v)) | An "Adzuna" label linked to Adzuna on every advert shown |
| Rate limits | API-request quota per plan; no per-second limit stated | "shown in your account"; may vary |
| Price | Free 14-day trial, then $45 to $2,800 a month | Free evaluation key; licence price not stated |
| Caching, keeping data | May keep it after the subscription ends (§9.8) | Remove all Adzuna data on termination |
| Automated applying | URLs may be used "to check, link to or apply to" a posting (§9.7) | Not stated; links go through Adzuna's own `redirect_url` |
| Fit for Northstar | **Good**, career-site endpoint only | **Poor** for a SaaS without a licence |

## Fantastic.jobs

Its terms live on the developer portal; `fantastic.jobs/legal` is only a privacy statement.
Unless marked otherwise, quotes come from the Terms & Conditions, "Last updated: May 19, 2026",
https://developer.fantastic.jobs/terms (read 2026-12-17).

### Who the terms cover

They cover the website, the developer portal and the API. They also apply when the data is bought
through a marketplace, whose own terms apply on top:

> "These Terms also apply when You access the Service or the data through a third-party
> marketplace, such as RapidAPI or Apify. The marketplace's own terms apply in addition." (§1.6)

So buying direct keeps one set of terms. Fantastic.jobs' own pages (other than the terms) don't mention RapidAPI, and
RapidAPI's terms page (https://rapidapi.com/terms) rendered no text without JavaScript. RapidAPI
isn't the channel to use.

### Where the data comes from

> "We collect job postings only from publicly accessible pages and do not collect data from behind
> a login. We do not require You to obtain permission from the original source before using the
> data as permitted in section 9, and these Terms are the same for every source. We cannot grant
> rights on behalf of the original sources and give no warranty or indemnity in respect of their
> terms." (§1.3)

The data has two parts, sold under one plan. The about page says Fantastic.jobs delivers
"3M+ from 300,000 + ATS career sites across 76 platforms" and "9M+ job board jobs per month
(including LinkedIn)" (https://fantastic.jobs/about). They are separate endpoints: "We recommend
starting with the active-ats or active-jb endpoints"
(https://developer.fantastic.jobs/documentation/recommended-strategy). The FAQ names the job-board
sources: "( linkedin , wellfound , ycombinator )" (https://developer.fantastic.jobs/faq).

**For Northstar:** call only `active-ats` (and its `expired`/`modified` companions). Never call
`active-jb`, which resells LinkedIn's and Y Combinator's postings. ADR-0003 rules LinkedIn out, and
NS-288 marks YC's hosts other than Hacker News as prohibited.

### 1. Storing and showing postings

> "Subject to sections 9.1 and 9.2, You may use the data obtained through the Service in Your own
> products and services. In particular, You may: (i) store the data in Your own database and
> combine it with Your own data; (ii) display job postings, including the full description and the
> link to the original posting, to Your users and to the public, for example on a job board, in an
> app or on pages indexed by search engines; (iii) send job postings to Your users by email, push
> notification or similar channels; (iv) use the data for search, matching, ranking,
> recommendations, alerts and analytics within Your products" (§9.5)

### 2. Commercial use in a SaaS

> "These uses are included in every plan, and no separate commercial licence is needed." (§9.5)

> "it does not prohibit ordinary internal use of the data, nor its use to power features within an
> end-user product (for example, a job board, ATS, matching platform, or HR tool that surfaces
> relevant jobs to its own users)." (§9.1)

AI processing is allowed within the product:

> "You may process the data with AI systems, including third-party large language model providers,
> to enrich, summarise, classify, embed or match job postings within Your products, provided the
> provider does not use the data to train models for anyone else." (§9.6)

### 3. Per-user resale

Showing each user the jobs that match them is allowed. Reselling the data itself is not:

> "You agree not to resell, sublicense, redistribute, or otherwise make available the raw data
> obtained through the Service to third parties as a standalone data product. Using the data
> internally or to power features within Your own product (for example, surfacing matched jobs to
> Your end-users) is permitted under Your subscription; bulk redistribution of the data itself is
> not." (§9.2)

> "You agree not to use the Service or any data obtained through the Service to create, operate,
> or offer a competing service , defined as a commercially offered product whose primary business
> purpose is the aggregation, resale, syndication, or redistribution of job posting data or job
> feeds." (§9.1)

So Northstar must never offer a feed, export or API of the postings themselves.

### 4. Attribution

Only statistics need a credit:

> "When You publish statistics or insights based on the data in reports, articles, press releases
> or similar public materials, You must credit Fantastic.jobs as the source, for example "Source:
> Fantastic.jobs"." (§9.5(v))

> "Except as set out in (v), no attribution to Fantastic.jobs is required." (§9.5)

### 5. Rate limits

There is a monthly quota of jobs and of API requests per plan (below). §9.4(v) also refers to
"the rate limits assigned to Your account", but their values aren't published: no per-second
limit is stated. The terms forbid going around the limits:

> "bypass, disable, circumvent, or interfere with rate limits, throttling controls, authentication,
> or any other security or access-control mechanisms of the Service" (§9.4(ii))

> "An API request will timeout after 60 seconds." (https://developer.fantastic.jobs/faq)

The pricing page asks for hourly polling: "Call it on a schedule, hourly if you can, and load the
jobs into your own database." (https://fantastic.jobs/api)

### 6. Price

From https://fantastic.jobs/api (read 2026-12-17; "Prices exclude tax"):

| Plan | Price a month | Jobs a month | API requests | Notes |
|---|---|---|---|---|
| Free trial | Free for 14 days | 500 | 100 | "No credit card" |
| Starter-5k | $45 | 5k | 2,500 | "No overage charges" |
| Starter-20k | $95 | 20k | 10,000 | Adds the Expired Jobs API |
| Pro-50k | $175 | 50k | 25,000 | Adds the Modified Jobs API |
| Pro-100k | $250 | 100k | 50,000 | "Overages at $0.0025 per job" |
| Higher tiers | $500 to $2,800 | 250k to 2M | 125k to 1M | Enterprise above 2M: custom |

> "Every ATS is polled hourly for new jobs." (https://fantastic.jobs/api)

Billing renews monthly until cancelled (§3.2). Marketplace purchases follow the marketplace's
billing (§1.6).

### 7. Caching and keeping data

> "When Your subscription ends or You move to a lower plan, You may keep the data You received
> while subscribed and continue to use it as permitted by this section 9. You are not required to
> delete it. Your access to the Service ends, so You will no longer receive new, modified or
> expired jobs. Sections 9.1, 9.2, 9.6 and 9.7 continue to apply to the data You keep." (§9.8)

> "If We notify You that a source or rights holder has objected to specific job postings, You will
> stop displaying those job postings publicly within thirty (30) days of the notice. If We notify
> You that a job posting contains personal data that must be erased, You will delete that personal
> data within thirty (30) days of the notice." (§9.8)

So Northstar needs a way to hide a posting and erase personal data on such a notice. The notice
comes by email to the account address (§12.2).

### 8. Automated applying

Nothing in the terms forbids applying. Using the returned URLs to check or apply is named as
allowed, and only using them to collect postings yourself is forbidden:

> "You may not use the Service, including the company list and the URLs, domains and source
> identifiers (such as source_slug ) it returns, to identify employers or career sites in order to
> collect job postings from those sources Yourself or through a third party. You may use these URLs
> and identifiers to check, link to or apply to the job postings You received from the Service, for
> example to confirm that a posting is still live." (§9.7)

That rule matters for Northstar. Its automatic discovery (NS-317) adds a found company board to
the watchlist and polls it. Doing that with a board learned from Fantastic.jobs' results would be
"collect job postings from those sources Yourself", so the integration must not feed `boardsIn` or
the watchlist. Re-reading the posting itself to check it is live, or to apply, is allowed.

The terms also say:
- "use any automated means (e.g. scrapers, crawlers, bots) to access the Service outside of the
  documented API surface" is forbidden (§9.4(v)). That covers the API only, not employers' sites.
- Raw HTML descriptions "can contain malicious code" (§8.2), and the terms suggest
  `description_format=text` (§8.3). Northstar treats posting text as untrusted already.
- Fields named `ai_*` "may contain inaccuracies" (§1.4). Northstar's fit score must not treat
  them as facts about the job.

## Adzuna

The API terms are on Adzuna's developer site: https://developer.adzuna.com/docs/terms_of_service
(read 2026-12-17; no version or date is shown). They begin: "Adzuna API users agree to abide by
the following conditions and Adzuna's general Terms and Conditions ." The general terms couldn't
be read (see "Pages that refused").

### 1. Storing and showing postings

What the API returns, from https://developer.adzuna.com/docs/search:

> "Please note we currently only provide a snipped of the job description in the response."

Its sample answer's link is Adzuna's own page, not the employer's:
`"redirect_url": "http://adzuna.co.uk/jobs/land/ad/129698749..."`.

Publishing listings is a permitted use when attributed (item 4). Nothing about storing them is
stated, beyond deleting them on termination (item 7).

### 2. Commercial use in a SaaS

> "The Adzuna API may be used for: Personal job search Publishing Adzuna ad listings Publishing
> Jobsworth salary estimates Personal and academic research Any other use, including commercial
> analysis, resale of data, and sales prospecting or lead generation, requires our written
> agreement."

> "Any use of the Adzuna API by a commercial, government or academic organisation, including any
> affiliates or individuals, is permitted subject to a 14 day trial period."

> "After the trial period ends, and for any use in a product or service that generates revenue or
> leads, a licence agreement is required."

A paid Northstar is "a product or service that generates revenue", so it needs Adzuna's licence.

### 3. Per-user resale

"resale of data" requires written agreement (quote above). Nothing else is stated about showing each
user their own matches; under a licence, its terms would decide.

### 4. Attribution

> "An API user shall label each displayed advert with the phrase "Adzuna" at least 116 X 23 pixels
> in size, wherein the word "Adzuna" shall be hyperlinked to http://www.adzuna.co.uk or the
> relevant local domain"

> "An API user agrees to direct all queries via Adzuna. Any attempt to contact a third party, even
> where they provide listings content, will be considered a breach of these terms and conditions."

"direct all queries via Adzuna" is about who to contact; whether every click must go through
`redirect_url` is not stated.

### 5. Rate limits

> "The plans available to you, and their limits, are shown in your account. We may vary limits
> from time to time."

> "Creation of multiple accounts for a single entity or individual will immediately be considered
> misuse and a breach of these terms and conditions."

### 6. Price

> "Every registered API user receives a free API key immediately, with no payment details
> required. The free tier is intended for evaluating the API."

> "Paid plans are available for personal and academic use at higher volumes."

The commercial licence's price is not stated: "Contact us here for more details."

### 7. Caching and keeping data

> "Upon termination of this agreement, for any reason and by either party, an API user shall
> immediately remove all insertion codes and data acquired from Adzuna from all pages of its web
> sites."

> "Either party may terminate this Agreement at any time."

How long data may be cached while the agreement runs is not stated.

### 8. Automated applying

Not stated in the pages read. Each listing's link is Adzuna's `redirect_url`, which lands on Adzuna's
own site, not the employer's application page, so Northstar's ATS readers can't use it directly. The
general Terms and Conditions, which may cover automated access to adzuna.co.uk, couldn't be read.

## Recommendation

**Use Fantastic.jobs, bought directly, calling only the career-site endpoints (`active-ats`,
plus `expired-ats` and `modified-ats` on the plans that include them).** Its terms allow
what a paid Northstar needs on every plan:
- storing postings;
- showing each user matched jobs in full with the original link;
- sending them by push or email;
- matching with an LLM;
- using the link to check or apply.

It gives the employer's own posting URL, which Northstar's ATS readers already handle. Five
conditions to build in:

1. Never call `active-jb` (LinkedIn, Wellfound, Y Combinator), because ADR-0003 rules those out.
2. Never offer the postings themselves as a feed, export or API (§9.1, §9.2).
3. Never feed a board or company found in its results into discovery or the watchlist (§9.7).
4. Be able to hide a posting and erase personal data within 30 days of a notice (§9.8).
5. Credit "Source: Fantastic.jobs" with a followed link on any published statistics (§9.5(v)).

**Don't use Adzuna for the SaaS** without a licence: any revenue-generating use needs one at an
unstated price. It also returns only a description snippet and an Adzuna link, so Northstar can't
read or apply from the employer's page. Its free key could still let Paul compare coverage during
the 14-day trial.

Plan size: Starter-20k ($95 a month) is the smallest plan with the Expired Jobs API, which keeps
closed postings out without re-reading each one. Starter-5k ($45) fits a first test if Northstar's
own liveness check (NS-173) handles closures.

## What Paul must sign up for

1. **Fantastic.jobs free trial**, directly at https://dashboard.fantastic.jobs/sign-up (linked
   from fantastic.jobs). 14 days, 500 jobs, 100 requests, no credit card. Accepting the account
   accepts the Terms above. Use an address he reads: material changes and §9.8 notices come by
   email (§4.1, §12.2).
2. After the trial, **pick a plan** (Starter-20k suggested) on the same dashboard; it renews monthly
   until cancelled (§3.2).
3. **Keep the API key secret.** It goes in `.env.app` when the integration ticket lands, never in
   code or chat (§2.2: "You must not share, publish, or commit credentials to source control").
4. **Adzuna: nothing now.** If Paul wants it later, he would register on developer.adzuna.com for
   the free evaluation key, then contact Adzuna for a licence before any paid use.

No key was made and no code reads either API yet. The integration needs its own ticket, which
must also allow the API's host, `data.fantastic.jobs`: the developer portal's example call is
`https://data.fantastic.jobs/v1/active-ats?time_frame=24h&limit=1`.

## Pages read

| URL | Result |
|---|---|
| https://developer.fantastic.jobs/terms | Read: Terms & Conditions, last updated May 19, 2026 |
| https://fantastic.jobs, https://fantastic.jobs/api, https://fantastic.jobs/about | Read |
| https://fantastic.jobs/legal | Read: privacy statement only (1 May 2024) |
| https://developer.fantastic.jobs, …/faq, …/documentation/recommended-strategy | Read |
| https://developer.adzuna.com/docs/terms_of_service | Read |
| https://developer.adzuna.com/overview, https://developer.adzuna.com/docs/search | Read |

## Pages that refused

| URL | What happened |
|---|---|
| http://www.adzuna.co.uk/terms-and-conditions.html (fetched over https) | Refused by the site: CloudFront "403 ERROR … Request blocked" |
| https://www.adzuna.com/terms-and-conditions.html | Refused by the site, the same CloudFront 403 |
| https://rapidapi.com/terms | Loaded but held no text without JavaScript; not needed (see "Who the terms cover") |

Adzuna's general Terms and Conditions therefore remain unread. Before any Adzuna use, read them in a
browser.
