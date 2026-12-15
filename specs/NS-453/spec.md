# NS-453 Verify readable resume imports and explain failures

Issue #1105. CPG-001/002, UX-014, ADR-0004 and ADR-0007.

## Goal and plan

The reader can recover selectable text but a model may prefix a bare address with
https://. The schema accepts only full HTTP(S) links. The validator correctly
rejects an invented URL. A generic mismatch also masks model failures.

- In packages/profile, reject the first invalid candidate as usual. When the only
  problems are optional link fields with added schemes, construct a second candidate
  omitting those links. Require exact bare address tokens and substantive profile
  content. Check the entire new candidate against the original text before writing.
  Reject an entirely empty extraction even on retry. Keep the file unchanged. Preserve all other refusals and successful links.
- In apps/api, expose a fixed failure category and item number where available.
  Never include private text. Report skipped link fields on successful recovery.
  For a failed verification or malformed extraction, allow a single fresh background
  attempt through the same guarded gateway. Never retry refusal, paused work, storage
  errors or ambiguous writes. Do not change the prompt, model or validator.
- In apps/web describe the affected section and next action. The user should never
  be told to convert a readable PDF to PDF.

## Verification

Synthetic tests for literal links, invented links, mixed failures, quote and number
integrity, limited retries, safe status results and wording. Run targeted tests and
workspace CI. Real user content stays out of git, logs, tests and model calls.
