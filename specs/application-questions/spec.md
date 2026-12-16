# Show each required question on the application page

Implemented for APPLY-001 and ANS-005 under ADR-0064 and the web, database and test rules.

## Reproduction

On revision 4d7e3c5, six required Greenhouse dropdowns produce six no_choice_answer stops in assemblePackage. The same input to draftableQuestions with unmatched enabled yields an empty array. The full page omits the answer section. The regression test uses synthetic data.

## Proposed behavior and checks

- [x] Show the six prompts under Needs you before manual application links. Explain any unsupported field. Keep manual input separate from automated drafting.
- [x] Confirm each answer for this job through the existing save action. Preserve other edits during refresh.
- [x] Bind each selection to its field, prompt and exact options. Check again in assembly and approval. A changed list must prompt again.
- [x] Test with the local test database. After five saves, show the remaining question. After the last save, verify a fresh queue resume key and successful filing for review.
- [x] Refresh after saving and while waiting for pickup. If pickup fails, keep the answer and offer a retry. Offer retry if the questions cannot be read.

## Observability and scope

Keep the application-scoped answer.approved event and package status events. Keep answers out of logs. Preserve submission approvals and undo. Never assume an uncertain send failed. No live application changes.

## Quick view follow-up

The application drawer must use the same confirmed save as the full page. A successful
save refreshes the drawer without dropping edits to the remaining questions. After the
last answer, check for pickup while the stored stop is still visible. Keep previous edits
through temporary read failures. Test with a waiting draft and with unanswered choices.
