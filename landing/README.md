# Northstar landing page

The [public site](https://meetnorthstar.app/) lives in `landing/` with its own npm lockfile. Astro builds static pages. They run independently of the app, Postgres, Temporal and the job API. The interactive demo reads browser components from the same checkout at build time. A Cloudflare Pages Function saves signups in D1 and optionally sends a confirmation through Brevo.

See [todo.md](todo.md) for release status, [launch.md](launch.md) for campaign drafts and the [private dashboard](#private-dashboard) for signup counts.

## Run locally

Use a checkout that includes both `landing/` and `apps/web/`. Use Node 24 as pinned in `.node-version` and npm. Run all commands from `landing/`. Only this directory needs a dependency install.

```sh
npm ci
npm start
```

Open the address printed by Wrangler. This builds Astro, applies the migration to a local D1 database, and runs Pages Functions. Use a sample address. Local signups stay in `.wrangler/state`. Restart after editing Astro files.

`npm run dev` provides Astro hot reload for design work. `npm run preview` serves a static build. Both skip the Pages Function, so use `npm start` when testing signups.

## Product tour

Choose **Product** in the header or visit `/product/`. The five icons open different stages of the application process. **Next** continues the tour through Career DNA and the growth plan. Each step has its own link, such as `/product/#review`. The screenshots support light and dark themes, full-screen viewing and a closer look at the highlighted detail.

The [tour content](src/product.js) pairs each step with real [application screenshots](../docs/screenshots/) containing sample data. The [WebP copies](public/assets/product/) preserve the originals’ dimensions. If a screen changes, review both themes for personal data, update the WebP files, then check the image description and the percentage coordinates of the zoom target on a phone. The landing site needs no running app or account data.

## Interactive demo

**Try the demo** opens `/demo/` on **Activity** without signup. Select the star to spin it or use the sky control to pause motion. The header respects reduced motion. **See progress** opens the Live view, where you can select a company to see its application. **Try it yourself** on each product chapter opens the matching screen. Exit returns to that chapter. To explore the sample workspace, try these paths.

- Choose **Jobs**, search for Spotify and open **UX Researcher**. Prepare an application, review the resume, edit an answer and approve. The demo allows ten seconds to undo an approval. The actual app allows two minutes.
- Open **Inbox**. Draft a reply, confirm a sample invitation under **Interviews** and open the brief. A previous Stripe submission and an Airbnb review are available from the start.
- Open **Account → Send applications for me**. Try the GitHub job with the rule on and off. It uses only an unchanged sample resume and a saved answer. Jobs with drafted answers always wait for review. Pausing in **Status** cancels pending sends.
- Open **Activity → Career DNA**. Select a skill, compare the previous report and check off tasks in **Growth plan**.

The [demo build](scripts/build-demo.mjs) bundles browser components, styles and artwork from the repository’s [web app](../apps/web/) into static files under `/demo/`. Keep the React, React DOM, Lucide, Zod and esbuild versions in sync with `apps/web/package.json`. No web server, sign-in, API keys or live accounts are needed for the workspace. The homepage and product page load their own smaller scripts.

The [sample workspace](src/sandbox/) replaces app routing, account alerts, logo lookup and data requests with local navigation, assets and in-memory examples. Scans, scoring, documents, messages, calendar events and interview answers are simulated. No job applications, emails or calendar responses are sent. The page blocks network connections and form submissions through its content security policy. Search terms and drafts stay out of URLs. Reset or reload discards the session. Joining the waitlist is a separate action on the homepage.

## Production on Cloudflare Pages

[Northstar](https://meetnorthstar.app/) is hosted by the Cloudflare Pages project `northstar-landing`. Its signup endpoint uses the `WAITLIST` binding for the D1 database `northstar-waitlist`. This project uses direct uploads. A local Git commit does not publish changes.

### Publish an update

After installing dependencies, sign in to the same Cloudflare account with Pages and D1 permissions. Run these commands in the standalone landing page directory.

```sh
npx wrangler login
npm run deploy -- https://meetnorthstar.app
```

For sign-in from a remote terminal, use `npx wrangler login --device --browser=false` in place of the first command. Only sign in on Cloudflare’s own dashboard. Never commit credentials, local database files or signup data.

The deploy command builds the site with its public canonical URL, looks up the D1 binding by name, applies pending migrations and uploads the assets and function together. It creates a temporary ignored `wrangler.json` from `wrangler.template.json` and removes it after deployment. Use the existing resources above. Uploading only the static output skips signup processing. If you connect a custom domain, use its HTTPS origin in the command after verifying the domain. This also sets `PUBLIC_ORIGIN`, the only hostname allowed to send confirmations and the source of the email’s fonts and images. Builds without a public origin and non-main branch builds are excluded from indexing.

Review [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and [D1 allowances](https://developers.cloudflare.com/d1/platform/pricing/) as traffic grows.

After deploying, check the social card, sitemap and waitlist with an address you control. This count query does not print email addresses.

```sh
npx wrangler d1 execute northstar-waitlist --remote --command "SELECT COUNT(*) AS signups FROM waitlist"
```

### What gets saved

The waitlist table stores an email address and UTC signup time. The optional study uses a separate table of aggregate counts. The server validates requests, rejects cross-origin writes, limits body size and handles duplicate emails with the same response. The form reports success only after the database confirms the write. Limit database access to the people handling early access.

### Turn on waitlist confirmations

1. Verify an address you control as a [Brevo sender](https://app.brevo.com/senders) named Northstar. Check that transactional sending is enabled. Without an authenticated domain, Brevo may substitute a sending address on its own domain. Check the [free plan limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) before launch.
2. Create a dedicated [API key](https://app.brevo.com/settings/keys/api). In Cloudflare, open **Workers & Pages → northstar-landing → Settings → Variables and Secrets**. Select **Production**. Save `BREVO_API_KEY` and `WAITLIST_FROM_EMAIL` (the verified sender address) as encrypted secrets. Keep both values out of Git and chat.
3. Redeploy using the command above. [Pages binds secrets at deployment time](https://developers.cloudflare.com/pages/functions/bindings/#secrets). Sign up once with a new address you control, check the inbox and Brevo transactional logs, then confirm that a repeat signup generates no new message.

Until both secrets are present, signups are saved without email. Only a new D1 insert on the production origin triggers one background request to Brevo. Existing signups are never emailed retroactively. The HTML and plain-text versions confirm the signup and explain when to expect early access. Neither includes a demo link or the visitor’s address.

Brevo failures do not undo a signup. Look for `waitlist_confirmation_failed` in Pages logs. The event contains an opaque request ID and the HTTP status or `unknown` for an uncertain outcome. Check provider logs before taking action. The function deliberately avoids retrying an ambiguous send. A successful signup confirms the database write, and only the provider can report delivery.

## Guided walkthrough

On the homepage, **How it works** opens the inline walkthrough. Spin the star to pick a different example. The job card opens the match. The resume card opens the review copy. The walkthrough follows one sample role through a scan, match, application preparation, approval, undo period, receipt, recruiter message, calendar invite and interview brief. The timer is accelerated. Nothing in the tour sends an application, signs into Google or connects to a real employer.

The header and footer use the original Northstar mark. The 3D hero uses the same curves and a local image fallback. Reduced-motion visitors can step through the tour manually. The pause controls stop animations, and the tour stops when it leaves view or the tab is hidden.

## Verification

```sh
npx playwright install chromium
npm test
```

Set `CHROMIUM_PATH` to use a system Chromium binary. The tests use local storage and a simulated mail service. A local Workers test checks the real mail request against the deployment compatibility flags. Keep `fetch_redirect_error` enabled for the pinned compatibility date so requests can reject redirects. They cover duplicate signups, validation, email layout with and without images, provider failures, the timed and manual tour, mobile menus, motion preferences and the WebGL fallback. The [interactive tests](tests/sandbox.spec.mjs) cover search, application preparation, review, automation, undo, decline, inbox, interview prep, Career DNA, growth, reset and the absence of API requests during a sample application.

## Private dashboard

From this directory, run `npm run dashboard` with Wrangler signed into the waitlist account.
The script runs a read-only query on the production database. It groups rows in D1 by UTC signup
date and writes a self-contained HTML snapshot under `~/.northstar/landing-reports/`. Open the
printed path locally. No email addresses are returned. No dashboard or read API is deployed.

The two seven-day periods count retained unique addresses and include the partial UTC day.
Manual removals change historical totals. Refresh by rerunning the command. Keep the report
off the public site and out of Git.

## Domain and search checks

1. In Cloudflare for `meetnorthstar.app`, add a [Single Redirect](https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/)
   matching only `www.meetnorthstar.app`. Use the [rule definition](cloudflare/www-redirect.json)
   for the dynamic destination, 301 status and query preservation. This is one rule, never a
   replacement for the zone's ruleset. Pages ignores hostnames in redirect sources.
2. Check for conflicting DNS and follow the [Cloudflare www instructions](https://developers.cloudflare.com/pages/how-to/www-redirect/).
   If www is unused, create a proxied A record named `www` pointing to `192.0.2.1`, TTL Auto.
   The edge handles this redirect before fetching the placeholder address. Keep the apex and mail
   records untouched. Wait for HTTPS and run `npm run check:live` to verify the root and a nested URL.
   This command only reads public pages. Failure on www means the redirect still needs attention.
3. In [Search Console](https://search.google.com/search-console/), use the Domain property
   `meetnorthstar.app`. If needed, verify with Google's exact TXT value in Cloudflare DNS.
   Keep the verification record. Submit `https://meetnorthstar.app/sitemap.xml` under Sitemaps
   and inspect the canonical home URL. Check indexing separately after Google crawls it.

## Optional headline study

The standard build serves version A. The demo and signup still emit local `northstar:goal`
events. No request to the study endpoint is made on the normal homepage. A local
`waitlist_confirmed` event can be a duplicate. Only a new D1 signup counts as a conversion.

The optional invitation at `/study/` asks permission before assignment. A participant sees
either “Your job search, on autopilot.” or “Your job search, on your terms.” with equal
probability. Everything else is held constant. The choice and event flags last for the tab.
Skipping or leaving clears them. Blocked storage falls back to the public page. Study pages
are excluded from the sitemap and marked noindex. No third-party analytics service is required.

- **Primary measure** is new signup addresses divided by enrolled tab visits. Demo and form opens
  help diagnose where visitors stop. Each of these client events counts once per enrolled tab.
  Repeats from new tabs, missed network events, multiple addresses and automated requests can
  skew results. Only the eight aggregate counters persist. There is no visitor ID or link to a
  waitlist record in the study table.
- **Before starting**, agree on a baseline, meaningful lift, required sample per arm, fixed end
  date and error guardrails. For example, detecting a change from 10% to 15% at 80% power and
  two-sided 5% significance takes about 690 independent observations per arm. This example is
  illustrative. Use the same invitation channels for both groups. Test only on local data.
- **During the study**, check the traffic split, form availability, mobile performance and
  `headline_counter_unavailable` errors. The write endpoint accepts only same-origin POSTs for a
  fixed set of goals. Client-supplied counts are best-effort. Monitor D1 usage and consider a
  rate limit before wide distribution. Measurement failures do not interrupt signup or email.
- **At the end**, report both sample sizes and uncertainty. Retain A when evidence is weak or
  counts are unreliable. Participants are volunteers, so outcomes may differ for other visitors.

### Enabling a reviewed study

The study schema is separate from normal migrations. After approval, initialize the counter
table once using `npx wrangler d1 execute northstar-waitlist --remote --file scripts/study.sql`.
Check that prior results have not been mixed into this run. On a POSIX shell, deploy with
`HEADLINE_STUDY=1 npm run deploy -- https://meetnorthstar.app`. The flag controls both the Astro
routes and the Pages function. Share only the invitation URL. Run
`npm run dashboard -- --study` to include the comparison. To stop collection, unset the flag
and redeploy normally. Existing signup rows and prior counts remain intact.

`npm test` uses Astro's test mode so it can exercise the study without changing the public
build. Use the regular deploy command to build fresh production assets. The local tests use
synthetic addresses and simulated email.
