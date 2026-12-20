# NS-590: Parse qualifications headings with a leading qualifier and intro prose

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

## Behavior
- A requirements heading may start with one qualifier: minimum, basic, preferred or required
  ("Minimum Qualifications:", "Basic requirements", "Preferred qualifications:"). The heading is
  still the whole line, so a sentence that merely mentions qualifications is never one.
- A "Preferred ..." heading reads its bullets as nice to have, never as must-haves. They count
  only when the description's must-have bullets were read too: a preferred list alone never
  stands in for a minimum list the reader missed.
- Between the heading and its first bullet, exactly one lead-in sentence may be skipped: a line
  of more than four words ending with ":" that says it introduces requirements ("following",
  "ideal candidate", "looking for", "you have/bring") and names no other section (about, benefits,
  perks, responsibilities, role, team, company, offer, love, do, day), e.g. "The ideal candidate
  will have the following:". Any
  other line before the first bullet (a second sentence, a colon-less, markdown, bold or long
  heading, "About us", "Responsibilities") ends the section with nothing read. The parser fails
  closed: bullets under a later section are never read as requirements (security review).
- After the first bullet, the first non-bullet line ends the list, as before; at most 20 bullets
  of each kind (must, nice), so a preferred list never uses up the minimum list's slots.
- The job fingerprint moves to `resume-evidence-v4`, so jobs already scored under the old reader
  are scored again on the next pass.
- Nothing outside a requirements heading is ever read: marketing or "about" copy never counts.

## Acceptance criteria
- [x] A description with "Minimum Qualifications:", an intro sentence, then bullets scores the
  bullets (matched terms and band), where today it scores `no_resume_match`.
- [x] "Basic requirements" and "Required qualifications" read as must-haves; "Preferred
  qualifications:" reads as nice to have.
- [x] A heading whose next section is another heading with bullets ("Benefits:") reads nothing.
- [x] Any line before the first bullet other than one lead-in sentence reads nothing, whatever
  shape the next section's heading takes (colon-less, `##`, bold, fullwidth colon, long, About,
  Responsibilities).
- [x] A description with no requirements heading still reads nothing (unchanged test).
- [x] A line that only mentions qualifications inside a sentence is not a heading.
- [x] The job fingerprint differs from the v3 one, so stored scores are refreshed.
- [x] Another section's long colon heading straight under an empty requirements heading ("What
  you will do in this role:", "Why you'll love working here:") is never a lead-in.
- [x] A preferred list alone, or beside a minimum list the reader could not read, scores
  `no_resume_match`.

## Failure modes
Plain code over text the job already stored: no dependency, nothing slow or down. A posting this
still can't read scores as it does today (`no_resume_match`, "suggest"), never higher.

## Observability
No new events or spans; `job.scored` already carries the band and reason codes.

## Out of scope
Reading requirements from free prose, markdown `#` headings, or tables; changing scoring weights;
a model in the path (code decides, ADR-0004).

## Open questions
A short lead-in of four words or fewer ending with ":" ("You have:") or a second intro sentence
ends the section, so its list is missed; missing a list is the safe side (the score stays where
it is today, never higher).
