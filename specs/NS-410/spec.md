# NS-410: read more HN and feed posting shapes with plain code, so fewer stay drafts

Status: in progress (agent 7, autonomous lane)
Parent: #794 (issue #979)
Requirements: SRC-012 (freshness first), SRC-006 (dedupe needs a title and company)
Rules that apply: ADR-0003, `.claude/rules/gateways.md` (permissive feeds: untrusted text, plain
code reads only the posting's own convention), NFR-SEC-004

## Why
An HN "Who is hiring?" comment or a feed item whose first line plain code can't read is saved as a
draft. A draft is never scored or queued. Since NS-374 item 32 the worker gives a few drafts a day
one `job-extract` pass, but the daily cap of 30 calls is shared with `jobs add`, and each pass
costs money. Common shapes that code could read are left to that slow, paid path.

## Behavior
The readers take these shapes too. Each splits fields only, and each holds to the existing
safety rules: the company is never a role, a work mode, a sentence about hiring, a slash list or
a known place.

HN first lines (`readHead`):
- A spaced `•` or `·` separates fields as a spaced dash does, under the dash line's stricter rules
  ("Acme • Senior Engineer • Remote"); an unspaced one stays part of a name ("Acme•AI").
- A first field "Role at Company" ("Senior Engineer at Acme | Remote", or the whole line). The
  split is on the last " at ". The company must read as a name (`nameLike`: no comma, "team",
  leading determiner or lowercase word other than `&`, `and`, `of`), and the title must not be
  prose or hiring talk ("We're hiring engineers at Acme", "Join us as Lead Engineer at Acme" stay
  drafts). When both this and the hiring form fit one field, it stays a draft.
- A first field "Company is hiring [a|an] Role", and also "is looking for" and "seeks"
  ("Acme (YC W24) is hiring a Senior Engineer | Remote").

Feed titles (`readTitle`):
- "Role @ Company" joins "Role at Company" in the first group, where exactly one form must fit,
  with the later forms' company rules plus `nameLike` ("Senior Engineer @ Remote" stays a draft).
- The hiring form also takes "is looking for" and "seeks", whose company must read as a name
  ("Our team seeks a Senior Engineer" stays a draft). "is hiring" keeps NS-363's rules unchanged.

Anything no pattern reads stays a draft, as before, and still gets NS-374 item 32's model pass.

## Acceptance criteria
- [ ] Tests built from synthetic lines show each new shape is read, and that every existing
      `readHead` and `readTitle` test still passes unchanged.
- [ ] Tests show the near misses stay drafts: a lowercase company after "at", hiring talk as
      the title, a known place, a mode or a role as the company, and two forms that both fit.
- [ ] `pnpm --filter @northstar/sources` lint, typecheck and test pass, and so does the worker's
      `feeds-scoring-e2e.test.ts`.

## Failure modes
Plain code with no I/O. A line it misreads is the risk, so every pattern refuses rather than
guesses. A refused line is a draft, as today. Every new pattern runs in linear time on hostile
input (a test reads a 200,000-space line); the bullet split uses literal spaces, never `\s*`.

## Observability
No change. The poll's spans and the `job.*` events already show saved jobs and drafts.

## Out of scope
- The model pass (it exists, NS-374 item 32).
- "Role - Company" in feeds and two-field "Role | Company": a team name ("Software Engineer -
  Payments") would be read as a company.
- Reading a line other than the first.

## Decisions made without Paul
Paul, relayed 2026-12-10: "give all agents my yes to everything that needs my approval". The
orchestrator cut the scope to item 1 after item 2 was found already built.
