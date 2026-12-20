# NS-583: Review course and credential skills in Grow

Issue #1490 · GRW-005, DNA-001, DNA-004

Parent: #1257

Approved cross-industry evidence expansion for Grow and Career DNA. Connect local course preview, completed modules, CSV imports, academic entry and public badge checks to candidate-scoped review and removal in Grow. Compare a connected mailbox only by explicit opt-in.

Verification

Test permissions, review isolation, safe imports and idempotent verified sync.

Keep evidence separate from locked employment facts and submission permissions. Synthetic fixtures only.

## Using Grow

In Courses and credentials, choose a public badge, enter a course or capstone, select a line from a local PDF, or pick a supported LinkedIn export CSV. Review the proposed skills, uncheck any that do not apply and confirm. Dismiss or remove hides the entry and removes its support. Local history remains append-only, and an identical import stays dismissed.

Badge checks need public JSON. Verification records a match at import time against a connected mailbox when explicitly requested. Northstar does not continuously monitor for revocations. If the issuer withdraws a credential, remove it. A failed public read leaves history untouched. For a topic suggestion only the topic entered for that purpose may go to a model. Do not include private information.
