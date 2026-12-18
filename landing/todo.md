# Northstar landing page launch

Updated 2026-12-18 UTC. The public waitlist is running. A GitHub merge and a Cloudflare
Pages deployment are separate release steps. The normal build keeps the study disabled.
Update this file after every release or account change. Mark a live item complete only after verifying it.

## Live and verified

- [x] [Homepage](https://meetnorthstar.app/), HTTPS, canonical URL, social image, robots file and [sitemap](https://meetnorthstar.app/sitemap.xml). All four public checks passed.
- [x] Cloudflare Pages and D1 save signups. The branded Brevo confirmation reached a test inbox.
- [x] Incoming mail forwarding and Gmail send-as work. The test reply used the Northstar sender and passed SPF, DKIM and DMARC.
- [x] Checked permissions. The current Cloudflare session covers Pages and D1. The browser connection failed before Search Console could open.

## Release checklist

- [x] Release authorized for GitHub main and Cloudflare Pages. Preserve the existing database and sender configuration.
- [ ] Merge the changes after the required checks pass.
- [ ] Deploy the merged landing page and verify the public routes, signup API and sitemap.

## Completed preparation

- [x] Prepare the [www Single Redirect](cloudflare/www-redirect.json). Cloudflare Pages ignores hostname rules in `_redirects`, so use the zone rule instead.
- [x] Draft the [privacy policy](src/pages/privacy.astro) and [terms](src/pages/terms.astro). Both are linked in the footer and signup form. Opening them preserves the typed email.
- [x] Add distinct canonical URLs, social metadata, sitemap entries and a real 404 page. Check that preview and study pages stay out of search results.
- [x] Generate the [private dashboard](README.md#private-dashboard) against live D1. The offline snapshot shows daily counts and seven-day growth without retrieving subscriber addresses.
- [x] Build an optional [headline study](README.md#optional-headline-study). Test both deployments locally. Version A remains the default. Normal builds exclude study pages.
- [x] Check opt-in, withdrawal and duplicate handling. Chromium and local D1 recorded visits, demo opens, form opens and new signups. No study table was created in production.
- [x] Draft [LinkedIn and X posts, follow-up, pilot invitation and rollout](launch.md). Render a captioned 26-second 1080p tour. The video and private dashboard stay outside the public repository.
- [x] Run the landing test suite with system Chromium. All 14 Node tests and 17 Playwright tests passed. The production build and personal-data scan passed.

## Remaining work in priority order

- [ ] **DNS and HTTPS** — Both live www checks failed. The current login lacks DNS and redirect permissions. Apply the [zone rule and proxied DNS record](README.md#domain-and-search-checks), then confirm `npm run check:live` passes all six checks, including a nested path and query.
- [ ] **Legal review** — Confirm the site operator, data retention, contact, terms and privacy wording with an appropriate reviewer. The technical checks do not establish legal compliance.
- [ ] **Search Console** — Verify ownership of the domain in Google Search Console, submit the sitemap and check indexing after a crawl. Keep all existing website and mail records.
- [ ] **Measurement** — Decide whether to run the optional study. Set the goal, sample size and end date before enabling it. Review the separate counter table, test the invitation and check `npm run dashboard -- --study`. No experiment is collecting data today.
- [ ] **Early access** — Confirm the onboarding destination, support capacity and removal process. Implement approved batches with suppression and duplicate protection before automating invitations. No invitations have been sent.
- [ ] **Promotion** — Approve channels, copy and video before publishing. Record feedback after the first week. No posts have been published.
