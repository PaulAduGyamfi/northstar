# Northstar landing page

The [public site](https://meetnorthstar.app/) lives in `landing/` with its own npm lockfile. It runs independently of the pnpm workspace, `apps/web`, Postgres, Temporal and the job API. Astro builds static pages. A Cloudflare Pages Function saves signups in D1 and optionally sends a confirmation through Brevo.

## Run locally

Use Node 24 as pinned in `.node-version` and npm. Run all commands from `landing/`.

```sh
npm ci
npm start
```

Open the address printed by Wrangler. This builds Astro, applies the migration to a local D1 database, and runs Pages Functions. Use a sample address. Local signups stay in `.wrangler/state`. Restart after editing Astro files.

`npm run dev` provides Astro hot reload for design work. `npm run preview` serves a static build. Both skip the Pages Function, so use `npm start` when testing signups.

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

Only an email address and UTC signup time go into D1. The server validates requests, rejects cross-origin writes, limits body size and handles duplicate emails with the same response. The form reports success only after the database confirms the write. Limit database access to the people handling early access.

### Turn on waitlist confirmations

1. Verify an address you control as a [Brevo sender](https://app.brevo.com/senders) named Northstar. Check that transactional sending is enabled. Without an authenticated domain, Brevo may substitute a sending address on its own domain. Check the [free plan limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) before launch.
2. Create a dedicated [API key](https://app.brevo.com/settings/keys/api). In Cloudflare, open **Workers & Pages → northstar-landing → Settings → Variables and Secrets**. Select **Production**. Save `BREVO_API_KEY` and `WAITLIST_FROM_EMAIL` (the verified sender address) as encrypted secrets. Keep both values out of Git and chat.
3. Redeploy using the command above. [Pages binds secrets at deployment time](https://developers.cloudflare.com/pages/functions/bindings/#secrets). Sign up once with a new address you control, check the inbox and Brevo transactional logs, then confirm that a repeat signup generates no new message.

Until both secrets are present, signups are saved without email. Only a new D1 insert on the production origin triggers one background request to Brevo. Existing signups are never emailed retroactively. The HTML and plain-text versions confirm the signup and explain when to expect early access. Neither includes a demo link or the visitor’s address.

Brevo failures do not undo a signup. Look for `waitlist_confirmation_failed` in Pages logs. The event contains an opaque request ID and the HTTP status or `unknown` for an uncertain outcome. Check provider logs before taking action. The function deliberately avoids retrying an ambiguous send. A successful signup confirms the database write, and only the provider can report delivery.

## Product tour

Spin the star to pick a different example. The job card opens the match. The resume card opens the review copy. Try the demo follows one sample role through a scan, match, application preparation, approval, undo period, receipt, recruiter message, calendar invite and interview brief. The timer is accelerated. Nothing in the tour sends an application, signs into Google or connects to a real employer.

The header and footer use the original Northstar mark. The 3D hero uses the same curves and a local image fallback. Reduced-motion visitors can step through the tour manually. The pause controls stop animations, and the tour stops when it leaves view or the tab is hidden.

## Verification

```sh
npx playwright install chromium
npm test
```

Set `CHROMIUM_PATH` to use a system Chromium binary. The tests use local storage and a simulated mail service. A local Workers test checks the real mail request against the deployment compatibility flags. Keep `fetch_redirect_error` enabled for the pinned compatibility date so requests can reject redirects. They cover duplicate signups, validation, email layout with and without images, provider failures, the timed and manual tour, mobile menus, motion preferences and the WebGL fallback.

## Measurement

Version A is fixed for everyone. No tracking service or split test runs by default. The browser emits local `northstar:goal` events with just a name and headline label. Goals include `demo_open`, `demo_review`, `demo_brief`, `waitlist_open` and `waitlist_confirmed`. A confirmed response can be a repeat submission. Use distinct confirmed signups when measuring conversion.

For a future headline test, keep the art, call to action and tour constant. Predefine the traffic split, minimum detectable change, sample size and test duration. Keep each returning visitor on the same variant, exclude internal previews, and check allocation, form errors and mobile performance before interpreting the results.
