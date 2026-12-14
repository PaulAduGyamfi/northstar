# Open questions and working decisions

The table preserves the original question IDs. The current defaults below describe the local beta. Future hosting, provider and budget choices remain open unless marked resolved. See the [runbook](runbooks/beta.md) for operating instructions.

| ID | Question | Why it matters | Default if unanswered |
|---|---|---|---|
| ~~Q-01~~ | **In use** | Product, repository and extension name | Northstar |
| Q-02 | Personal tool only, or a product for other job seekers later? | Multi-tenancy, auth, billing, data isolation, and how hard we lean on ToS-sensitive features. A free public Career DNA launch (DNA-010, NS-131) depends on it. | Single-tenant, but no single-user shortcuts in the data model (every row has `candidate_id`). |
| ~~Q-03~~ | **Resolved 2026-11-24:** "AI detection" = answers that don't read as AI-written. ADR-0003 accepted. | | |
| ~~Q-04~~ | **Implemented** | TypeScript workspace with Next.js, Temporal, Playwright and Postgres with pgvector. | [System design](architecture/system-design.md) |
| ~~Q-05~~ | **Resolved 2026-11-24:** target roles, comp, locations etc. are live settings, editable any time in the app (SRC-017). Initial values are entered during onboarding. | | |
| Q-06 | What budget should be reserved for external services and possible hosting? | Model usage and optional providers affect recurring costs. | Review [metered costs and caps](cost-model.md). Job embeddings are optional. No contact provider is assumed. |
| ~~Q-07~~ | **Implemented** | Which items can proceed without a manual decision? | Eligible profile-only packages, prep plans, fixed follow-ups and fixed recruiter replies have built-in rules. Pause **Sending applications** in Status to block sends. See [ADR-0050](adr/0050-send-applications-built-only-from-pauls-own-details.md) and [ADR-0053](adr/0053-fixed-text-queue-kinds-approved-by-default.md). |
| Q-08 | Daily application cap you're comfortable with? | Reputation and quality vs. volume. | 25/day. |
| Q-09 | Growth tracker details: weekly hours available; target dates (e.g. SAA exam date); what "production hardening" means for Scripture Challenge; Backpocket's repo and current milestone; why Countersign is backlogged and when to revisit. | Planner can't balance without capacity and goals. | 8 h/week, WIP 3 (Backpocket, SAA, FDE pathway in focus; Scripture Challenge in maintenance; Countersign backlogged). |
| Q-10 | Should a hosted deployment be supported later? | Remote access, account security and data handling. | The beta runs locally. Optional scheduled Google reads use polling. |
| Q-11 | Which Google account should you connect? | OAuth scope and privacy. | The account is chosen at sign-in. Scheduled reads and approved writes have separate, optional connections. |
| ~~Q-12~~ | **Resolved 2026-11-24:** all differentiators D-01…D-12 accepted; freshness (D-01) is the top sourcing priority. D-13…D-17 proposed. | | |
| Q-13 | **9-month funnel numbers** (rough is fine): # applications, # any human response, # recruiter screens, # technical rounds, # onsites/finals, # offers; roles/levels targeted; channels (cold / referral / recruiter); remote/location constraints; comp you've quoted; any feedback received. | Tells us *which stage* is leaking before we prescribe fixes (13-search-diagnostics). | The app backfills this from Gmail (DX-001), but your numbers let us start diagnosing now. |
| Q-14 | Confirm your **official end date** at Mastercard (from HR or separation paperwork) and what your resume and LinkedIn currently show. | Date inconsistencies can fail background checks late in the process (DX-011). | Use the official HR date everywhere. |
| Q-15 | Can you share the current resume (PDF/DOCX) and LinkedIn URL? Put the file in `data/` (gitignored), never in the repo. | Baseline for resume audit, recruiter-eye simulation, profile grade. | — |
| ~~Q-16~~ | **Provider selected, integration deferred** | 1Password is the planned password manager. | The local vault handles supported accounts. No password mirror runs today. See [ADR-0039](adr/0039-accounts-on-account-wall-career-sites.md). |
| ~~Q-17~~ | **Resolved 2026-11-24:** license Apache-2.0; CI, branch protection and commit checks added (NS-101); tickets are GitHub Issues; Paul works in auto mode and oversees; toolchain per ADR-0011; Gmail weekly reconnect is acceptable for now; agents build and label eval sets. | | |
| Q-18 | Is it OK that employers see a tagged address like `you+ns-7k3q2m@example.com` on applications Northstar submits (VER-007)? | It makes reply tracking exact, but a recruiter may notice the tag. | Yes, with a per-company switch to use the plain address. |
| ~~Q-19~~ | **Implemented as an option** | OpenAI embeddings suggest possible duplicate jobs for review. | The switch defaults to on. Embedding jobs requires an OpenAI key and a similarity threshold. Saved settings override the file defaults. See [ADR-0033](adr/0033-openai-embeddings-for-job-dedupe.md). |
