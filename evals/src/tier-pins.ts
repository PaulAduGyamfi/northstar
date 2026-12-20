// The tier pins (NS-502): each registered route's model, read by the tier test and by the route
// governance test, which fails a route missing from this list.

// Each route's model, by ADR-0076's "Moves". A route moves only with its eval re-recorded on the
// new tier at or above its Opus baseline (NS-480); anything else stays on claude-opus-5-5.
export const TIER_PINS: Readonly<Record<string, string>> = {
  "answer-draft": "claude-sonnet-5-5",
  "cover-letter": "claude-sonnet-5-5",
  "form-map": "claude-opus-5-5",
  "interview-brief-summary": "claude-sonnet-5-5",
  "job-extract": "claude-haiku-5-5",
  "job-match": "claude-haiku-5-5",
  "mail-classify": "claude-opus-5-5",
  "outreach-draft": "claude-opus-5-5",
  "positioning-thesis": "claude-sonnet-5-5",
  // NS-558: top, on hand-written fixtures until Paul records it (ADR-0016 item 8).
  "profile-copy-draft": "claude-opus-5-5",
  "profile-extract": "claude-sonnet-5-5",
  // NS-540 (ADR-0086): mid, thinking off, recorded by its own live run.
  "career-dna-preview": "claude-sonnet-5-5",
  "question-confirm": "claude-haiku-5-5",
  "recruiter-extract": "claude-haiku-5-5",
  "reply-draft": "claude-opus-5-5",
  "resume-tailor": "claude-sonnet-5-5",
  "story-draft": "claude-opus-5-5",
  // NS-513: Haiku passed every case Opus passed (4/6 against 3/6).
  "coursework-skills": "claude-haiku-5-5",
  "course-section-skills": "claude-haiku-5-5",
  "udemy-section-skills": "claude-haiku-5-5",
  "verification-extract": "claude-haiku-5-5",
};
