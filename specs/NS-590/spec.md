# NS-590: Parse qualifications headings with a leading qualifier

Status: in progress (issue #1505, Parent #1257, agent-filed)
Requirements: SRC-013 (fit drives the queue), DNA scoring stays evidence-only (ADR-0004)
Rules that apply: ADR-0004 (no fabrication: fit comes from the posting's own requirement lines),
`.claude/rules/ticket-rules.md`, `packages/sources` fit scoring (NS-116)

## Why
Some boards give only a plain description. `descriptionRequirements` (`fit/score.ts`) then reads
the bullets under an explicit requirements heading. It misses two common shapes: a heading with a
leading qualifier ("Minimum Qualifications:") and an intro sentence between the heading and the
first bullet. Such a posting extracts nothing, scores `no_resume_match` and lands "suggest"
whatever its real fit, so Paul is pointed at the wrong jobs.
This ticket reads the first shape; the second is held for Paul in NS-591 (#1507).

## Behavior
- A requirements heading may start with one qualifier: minimum, basic, preferred or required
  ("Minimum Qualifications:", "Basic requirements", "Preferred qualifications:"). The heading is
  still the whole line, so a sentence that merely mentions qualifications is never one.
- A "Preferred ..." heading reads its bullets as nice to have, never as must-haves. They count
  only when the description's must-have bullets were read too: a preferred list alone never
  stands in for a minimum list the reader missed.
- Any line between the heading and its first bullet (an intro sentence, another section's
  heading in any form) ends that section with nothing read. The parser fails closed: bullets under
  a later section are never read as requirements. Skipping an intro sentence was tried three ways
  and each let another section's bullets in (security and code reviews), so it is held back for
  Paul's call in NS-591 (#1507).
- After the first bullet, the first non-bullet line ends that section. Reading goes on, but only
  another requirements heading opens a new section, so an earlier "Minimum" or "Preferred" list
  never hides a later "Qualifications:" list that main read. At most 20 bullets of each kind
  (must, nice), so a preferred list never uses up the minimum list's slots.
- The job fingerprint moves to `resume-evidence-v4`, so jobs already scored under the old reader
  are scored again on the next pass.
- Nothing outside a requirements heading is ever read: marketing or "about" copy never counts.

## Acceptance criteria
- [x] A description with "Minimum Qualifications:" then bullets scores the bullets (matched terms
  and band), where today it scores `no_resume_match`.
- [x] "Basic requirements" and "Required qualifications" read as must-haves; "Preferred
  qualifications:" reads as nice to have.
- [x] A heading whose next section is another heading with bullets ("Benefits:") reads nothing.
- [x] Any line before the first bullet, an intro sentence included however it is worded, reads
  nothing, whatever shape the next section's heading takes (colon-less, `##`, bold, fullwidth
  colon, long, About, Responsibilities).
- [x] A description with no requirements heading still reads nothing (unchanged test).
- [x] A line that only mentions qualifications inside a sentence is not a heading.
- [x] The job fingerprint differs from the v3 one, so stored scores are refreshed.
- [x] A preferred list alone, or beside a minimum list the reader could not read, scores
  `no_resume_match`.
- [x] A "Preferred" or "Minimum" list before a plain "Qualifications:" list never hides the
  later list's must-haves (final review).

## Failure modes
Plain code over text the job already stored: no dependency, nothing slow or down. A posting this
still can't read scores as it does today (`no_resume_match`, "suggest"), never higher.

## Observability
No new events or spans; `job.scored` already carries the band and reason codes.

## Out of scope
Reading requirements from free prose, markdown `#` headings, or tables; changing scoring weights;
a model in the path (code decides, ADR-0004).

## Open questions
Postings with an intro sentence between the heading and the bullets still score as they do today
(`no_resume_match`, "suggest"). Whether to read them, and how, is NS-591 (#1507, needs:paul).
