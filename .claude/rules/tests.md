---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "**/*.spec.ts"
  - "**/tests/**"
  - "**/__fixtures__/**"
---

# Tests

- One promise per test, named as a sentence (`submitting twice sends one application`).
- Assert exact values, not "truthy".
- To prove "safe to repeat", run the operation twice and compare.
- To prove a gateway refuses, call it without an approval and assert the specific error.
- No real network, model, Gmail, Calendar, GitHub or ATS. Use recorded fixtures and fakes.
  The one exception is Temporal's test server, downloaded from `temporal.download` by the
  worker's `temporal.test.ts` (NS-224); never add another host without Paul. The sandbox
  doesn't allow that host, so those tests run in Paul's shell or CI; never widen the sandbox for
  them.
  No sleeps; use fake timers or Temporal's test environment.
- In `packages/gateways` a real Chromium in a test launches with
  `proxy: { server: <a closed loopback port> }` (any bypass list loopback only, no `--proxy`
  argument) and routes on the context, never only the page: without a proxy, Linux Chromium takes
  `HTTPS_PROXY` from the environment, and its own requests bypass `page.route`. A setup file
  (`test/browser-proxy-guard.ts`) fails any launch that doesn't. `apps/worker` and `apps/web`
  don't follow this yet.
- Fixtures are synthetic: `example.com` emails, invented people and companies, fake keys
  (`test-key`). **The repo is public**, so never paste a real email, resume or job thread.
- Never delete, skip or loosen a test to get green without Paul's written approval in the plan.
