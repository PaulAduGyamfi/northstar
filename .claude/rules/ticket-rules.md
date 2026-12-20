---
paths:
  - "apps/**"
  - "packages/**"
---

# Rules from the ticket history (NS-471)

Short rules that came from single tickets. Each line points to its ticket; the full wording is in
`docs/history/tickets.md` or the area's `docs/history/<area>.md`, and still applies.

## Sending and approvals

- An ambiguous submission never retries automatically (NS-446). A missed response is never a
  reason to report success or submit the file again (NS-452). Never retry a refusal, a pause or an
  uncertain write (NS-453).
- Never change an existing approval's attachment; check its hash again in preparation and at the
  gateway (NS-454).
- A waiting request alone is never approval (NS-435). Never call generated text user-authored
  (NS-446), or store the model's suggested wording as an answer the user wrote (ADR-0075).
- `fill-only` never gets a press that acts (NS-459). The aged-decision exception (ADR-0057) never
  extends to attempted submissions, and nothing manufactures approvals (NS-439).
- Never infer submission from a network success or clear a claim because a field is marked
  invalid (NS-436). Never log or save a verification code or puzzle image; suppress the
  verification screenshot (NS-121; NS-595 keeps one, of a refused Lever send's answer page with
  no check on it). On timeout, check the handoff before any retry.
- Scheduled pipeline starts keep REJECT_DUPLICATE; a wake needs a fresh pipeline heartbeat
  (NS-433).
- The Lever submit exception holds on `jobs.lever.co` only (NS-467).

## Data

- Resume removal is never a hard deletion (NS-447). Never store a completely empty extraction;
  keep CLI imports strict; never infer a relationship for an ambiguous key (NS-453, NS-454).
- Resolving duplicates never cancels or merges existing applications; only a user links a
  suggestion; never merge on the local score; never invent missing posting fields (NS-444,
  NS-458).
- Only the session Add endpoint passes `restoreRemoved`; extension snapshots can't restore a link
  (NS-438).
- Unreadable archives are unchecked, not clean; report flags, never metadata values (NS-442).
- Grant status alone never proves that a writer is running (NS-443).

## Network and privacy

- LinkedIn (ADR-0063, ADR-0069, ADR-0070): never follow a URL from email. Since NS-476 nothing
  requests `www.linkedin.com` in the background (ADR-0068's lookup is gone); Save this job reads
  only the tab the user opened, after the click. Never a scored job from a link alone. Employer
  reads use `readEmployerPosting` with `postingFetch` only: no redirects, cookies, page scripts,
  prohibited sites, model calls or applications.
- GitHub evidence (NS-448, ADR-0065): unauthenticated `api.github.com` only; no page DOM,
  private token or extra host permission; no source patches, commit messages, real names or
  emails stored or logged; activity never proves authorship or completion.
- Self-reported work samples stay local and unfetched (ADR-0066).
- Imported layouts (ADR-0062): only verified in-place edits, else the untouched original; a
  legacy PDF or DOCX source needs a fresh upload; never expose document bytes or source text.
- The launcher never accepts a foreign listener on port 3100 (NS-437).

## Code boundaries

- `requestApprovalWithFacts`, `requestApprovalIfEligible`, `requestTypedAnswer` and (NS-525)
  `requestCardApproval` are exported from `approval-write.ts` only, never the package index;
  `editRequest` isn't exported.
- Only Settings → Job site accounts names `markAccountPaulOwned` (a boundary test).
- Nothing outside `packages/gateways/src/mail/` imports `drafts.ts` or `consent.ts`, and nothing
  outside tests replaces the global `fetch`.
