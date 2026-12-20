# ADR-0065: Public GitHub contribution evidence from an explicit extension sync

Status: Accepted (delegated under ADR-0016, NS-448)

## Context

The user requested GitHub project sync through the extension to enrich Career DNA with skills and useful stats. Repository language shares, stars and ownership alone do not prove an individual's contribution or proficiency. The existing generic project scraper could also mistake a GitHub percentage or README checklist for completion.

## Decision

Add an explicit public-repository sync using the active tab URL and an optional GitHub name the user selects on their own profile page. The extension retains this choice locally. The API can reuse an existing selection for the same project or a single previously chosen name. With no clear identity, save public stats with a null username and skip commit reads. Never infer the user from the repository owner. Do not extend the extension token to read private Northstar profile data or request additional Chrome permissions. The new extension-authenticated POST `/growth/github-sync` keeps the API's default 16 KiB body limit. Saved project reads at `/growth/github` require the user's session. No background GitHub scan, private-repository token, source DOM scrape, source patch storage, or external write is added.

Read only public `api.github.com` responses through fixed-host DNS/IP-checked fetching, without credentials. Bound response size to 512 KiB, each fetch to five seconds (DNS has its existing five-second bound), successful cache to five minutes, rate limit and missing project cache to one minute, cache keys to 100 and network requests to 40/hour. Retry a transient GET once per sync within the same budget. Allow an immediate fresh attempt after temporary failures or incomplete attribution. Read at most two recent commits filtered by the supplied username and require matching author login and detail SHA. Exclude merge commits, fork attribution, generated/vendor files and removed-only edits. A source-file extension in an attributed change supplies language activity evidence. This remains GitHub's attribution, not verified human authorship, completion or a skill rating.

Store append-only snapshots with provenance in migration 0175. Join active Grow projects for current reads and stable citation IDs. Preserve existing manual project titles, notes and completion, merging evidence under one citation when needed. User-removed projects stay removed. Stats-only sync creates no skill evidence. The existing Career DNA rubric remains unchanged: attributed language activity reaches its evidence reader and role/skill matching, without manufacturing engineering points through stronger prose. Report refresh failure is reported separately from successful durable storage.

## Repository skill discovery

An explicit sync also returns project-level suggestions. Match known skills in the
description, GitHub topics, up to 30 release tags, language names and a bounded
README excerpt. Inspect ordinary blob paths in the recursive default-branch tree.
If the response is too large, read the root and up to three subtrees. Read up to
three direct dependency manifests by validated blob ID, favoring application code.
All reads share the public client's limits. Missing optional reads leave the base
sync usable. Show a partial scan when the tree, manifests, time or network budget
limits coverage.

Keep up to 80 canonical names and their source labels in the existing snapshot.
Retain no raw text, file paths, diffs or unrecognized tags. Only the session can
read the project list. The extension receives the suggestion count. No new
permission, credential or periodic scan is needed. A newly added package import
can supply personal tool evidence only through the existing attribution checks.
Project suggestions alone never feed personal skill matching or application facts.

## Consequences

Public sync is useful without another secret or surprise consent prompt. Private repos, full commit history, pull-request review evidence and authenticated identity verification remain outside this slice. A user-entered name is not independently verified; every displayed contribution is explicitly attributed to that name. GitHub rate limits or large commit responses can leave stats saved with a visible incomplete attribution check. Repeat sync is idempotent and can retry a report refresh. No resume fact or approval gate changes.
