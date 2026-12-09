# NS-283 slice 3c: refresh a brief from the company's own website

**Issue:** #461 (CAL-005) · **Parent spec:** `specs/NS-283/spec.md` (slice 3c) · **No migration**

## What
On a brief Paul has opened on `/interviews`, a button reads the company's own home page and shows
the brief again with what the site says about the company. Nothing runs in the background: the
site is read only when Paul presses the button, once per press.

## Rules that apply
- ADR-0003 (sourcing boundaries): `readCompanySite`'s rules stay as they are. Its terms are
  declared first, robots.txt is asked first, both reads go through `safeFetch`, and only a domain
  Paul entered is read.
- NFR-SEC-004: the page is untrusted text. It is only quoted, verbatim, and checked.
- Spec slice 2's security review: `saveCompanySnapshot` gets `readCompanySite`'s page unchanged.
- ADR-0007 (fail small): a site that can't be read still answers the stored-postings brief, with
  the reason in words.

## Plan
1. **API** (`apps/api/src/interview-brief.ts`): `POST /interviews/brief/refresh`
   `{ detectionId }`, session only.
   - Same checks as the GET: `not_found`, `not_confirmed`, `no_job`.
   - It reads the company's domains Paul entered (`readCompanyDomains`). With none it answers
     `409 no_domain` and reads nothing.
   - Only one refresh runs at a time; a second one answers `409 busy`.
   - It reads each domain in order through `readCompanySite`, at most `SITE_TRIES` (2), and keeps
     the first page that reads. The API uses its existing `ingest` fetch deps.
   - With a page, it builds the snapshot with that page and saves it through
     `saveCompanySnapshot`, the page passed unchanged. A refusal answers
     `503 snapshot_refused` and shows nothing unchecked. Then it builds the brief with the same
     snapshot and page, checked by `checkInterviewBrief` with the page.
   - With no page, it answers the stored-postings brief, as the GET does.
   - It answers `{ site: "read" | <SiteRefusal>, saved, brief }`. Beyond the brief's quoted lines
     and a site line's source (the page's URL, as the GET already answers it), it never answers
     the page's text. The web page names the source "the company's own website", never its address.
2. **Web** (`brief-preview.tsx`, `src/interview-brief.ts`):
   - An open brief gets "Read the company's website" (`refreshLabel`). It uses a longer time
     limit (`SITE_REFRESH_TIMEOUT_MS`, 100 s).
   - The brief is replaced by the answer.
   - The intro says what it was built from. A refusal is worded by `siteWords`, never by code.
3. **Docs:** AGENTS.md, `.claude/rules/api.md` and `.claude/rules/web.md` if they list endpoints,
   and the parent spec's 3c line.

## Acceptance criteria
- [ ] A refresh with a readable page answers a brief whose about lines cite the site. It saves
      one snapshot whose site URL is the page's, and the page passed to the save is the one read.
- [ ] A site refusal answers the stored-postings brief, its reason, and `saved: false`, with
      nothing saved.
- [ ] No domain: `409 no_domain` and no read. Not confirmed: `409` and no read. Busy: `409 busy`.
- [ ] A save refusal answers `503 snapshot_refused`.
- [ ] Only the first `SITE_TRIES` domains are tried, in order, stopping at the first read.
- [ ] The page words each answer in plain words (the readability test holds).

## Out of scope
- A background or scheduled site read.
- Reading pages other than the home page.
- Choosing which domain to read.
- The model summary (slice 5).
