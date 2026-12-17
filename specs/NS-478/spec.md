# NS-478: Read the terms of two job-data APIs

Parent: #1191 (NS-470, SaaS Phase 1). Issue: #1199.

## What

Research only. Read the current terms of Fantastic.jobs (its Career Site API) and Adzuna's API,
and write `docs/job-data-apis-terms.md` beside `docs/job-data-apis.md` (NS-317).

For each provider the doc covers, with the quoted clause and its URL:

- storing and showing postings;
- commercial or SaaS use;
- resale to each user (per-user resale);
- attribution;
- rate limits;
- price;
- caching;
- anything that forbids automated applying.

It ends with a recommendation and what Paul must sign up for.

## Not in scope

No code, keys, sign-ups or settings. Paul picks the provider (NS-470's "Waiting on Paul:
job-data API vendor").

## How

Read each provider's public terms pages. If a page refuses the fetch, say which page and use
another public copy of the same terms, marked as such. Quote only what the page says; mark
anything not found as "not stated".

## Done when

The doc exists with every item above for both providers, each quote with its URL and the date
read, a recommendation, and the sign-up steps. The reviewer found nothing critical.
