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
- Between the heading and its first bullet, up to three lines of prose are skipped. Another
  heading (a line ending with ":") or a fourth prose line stops the search: bullets under a later
  section ("Benefits:", "About us:") are never read as requirements.
- After the first bullet, the first non-bullet line ends the list, as before; at most 20 bullets.
- Nothing outside a requirements heading is ever read: marketing or "about" copy never counts.

## Acceptance criteria
- [x] A description with "Minimum Qualifications:", an intro sentence, then bullets scores the
  bullets (matched terms and band), where today it scores `no_resume_match`.
- [x] "Preferred qualifications:" and "Basic requirements" headings read their bullets.
- [x] A heading whose next section is another heading with bullets ("Benefits:") reads nothing.
- [x] A heading followed by more than three lines of prose before any bullet reads nothing.
- [x] A description with no requirements heading still reads nothing (unchanged test).
- [x] A line that only mentions qualifications inside a sentence is not a heading.

## Failure modes
Plain code over text the job already stored: no dependency, nothing slow or down. A posting this
still can't read scores as it does today (`no_resume_match`, "suggest"), never higher.

## Observability
No new events or spans; `job.scored` already carries the band and reason codes.

## Out of scope
Reading requirements from free prose, markdown `#` headings, or tables; changing scoring weights;
a model in the path (code decides, ADR-0004).

## Open questions
A lead-in of four words or fewer ending with ":" ("You have:") reads as another heading, so its
list is missed; missing a list is the safe side.
"Preferred qualifications" bullets count as requirements here, as the issue asks; that can only
lower a score (more unmatched musts), never raise one without matching evidence.
