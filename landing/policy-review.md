# Northstar website policy review

**Published website copy · December 19, 2026 · Legal review open**

Scope covers the public website, product tour, interactive demo, waitlist, confirmation email and contact inbox. The installed app, connected accounts and future invitations need their own review. This record documents observed behavior and open decisions. It provides no legal certification.

## What the operator confirmed

An individual in New York operates Northstar. Keep removal manual for now. No fixed retention period has been approved. The owner authorized publication using the Northstar name and location only. Confirm the legal name, any trade name, required business contact details, intended markets and audience privately with the reviewer.

## How information moves

| Area | What happens | What to verify |
| --- | --- | --- |
| [Signup](functions/api/waitlist.js) | [Cloudflare D1](migrations/0001_waitlist.sql) stores a lowercased email address and UTC signup time. Duplicate entries get the same response. Saving happens before email delivery, without proof of mailbox ownership. | A signup alone cannot demonstrate who entered the address. Review whether to verify ownership before invitations. |
| Administration | The private subscriber view can display addresses and signup times. The [offline report](scripts/dashboard.mjs) counts by day. | Limit access to the operator. A saved report or export may outlive a database change. |
| [Confirmation](email/send.js) | A new entry can trigger a Brevo email. The message can load fonts and artwork from the site. Replies go through Cloudflare Email Routing to Gmail. | Review Brevo tracking, message previews, delivery logs, mailbox settings and provider terms. Verify the monitored reply address after any sender change. |
| [Demo](src/sandbox/state.js) | The sample session lives in browser memory. Reset and reload clear demo edits. Waitlist signup is separate. Cloudflare handles site requests. | Keep personal information out of demo examples. Recheck tracking settings when deploying. |
| [Headline test](src/scripts/events.js) | Off in production at review. Opt-in uses tab storage. An enrolled form sends its version alongside the email. [Separate totals](study/counters.js) contain no email or visitor ID. | Leaving stops future event collection in that tab. Previously aggregated counts remain. Review the invitation before enabling measurement. |

## Responding to requests manually

1. Monitor the [published contact](https://meetnorthstar.app/privacy/) and spam folder. Accept plain-language opt-outs, including messages from someone who never joined. Pause any pending outreach to the address. No special wording or identity documents are needed to stop marketing.
2. Distinguish a stop request from a request to access, correct or erase data. Verify control of the mailbox before disclosing records or changing an address. If an address is inaccessible, arrange a proportionate alternative privately. Never disclose another person's membership.
3. For removal, use the restricted Cloudflare D1 dashboard. Check the database, table and exact normalized address, including any plus tag. Remove only the requested entry and verify it is absent. Do not paste addresses into terminal history, tickets or this repository.
4. For a broader deletion request, review correspondence, provider logs, message copies and any exports separately. Check for an applicable duty to preserve records. Explain any exceptions or temporary backup retention. Reapply removals after a restore and before contacting anyone.
5. Document the date, scope, action and unresolved items in a restricted record. Minimize personal details. Never use a deletion request as a promotional opportunity.
6. Deleting the active row permits a new submission. There is no automatic block on re-entry. Before invitations, agree on a restricted opt-out record, its lawful use and retention, and check it against every batch. Do not treat a fresh form submission by itself as renewed permission.

## Questions for the reviewer

- **Identity and scope.** Is the operator identification sufficient? Confirm launch markets and age groups, and whether additional notices are needed for visitors elsewhere or for minors. Review the [New York Attorney General’s child data guidance](https://ag.ny.gov/sites/default/files/2025-05/nycdpa-guidance.pdf).
- **Retention.** Agree on a reason to keep each category, review frequency, end condition, disposal process and backup handling. Include waitlist closure, opt-outs, the inbox, exports, [D1 history](https://developers.cloudflare.com/d1/reference/time-travel/) and [Brevo logs and previews](https://help.brevo.com/hc/en-us/articles/4415743225746-Configure-a-custom-retention-period-for-your-transactional-logs-and-email-previews). Account-specific periods remain unverified. See the [FTC retention guide](https://www.ftc.gov/business-guidance/resources/protecting-personal-information-guide-business).
- **Handling sensitive information.** Assess actual data, including unexpected material in support messages, against [New York GBL §899-aa](https://www.nysenate.gov/legislation/laws/GBS/899-AA) and [§899-bb](https://www.nysenate.gov/legislation/laws/GBS/899-BB). The waitlist table alone does not establish coverage.
- **Email.** Classify the confirmation and each future invitation by primary purpose. Brevo’s terminology alone cannot determine legal treatment. For US commercial mail, review accurate sender and subject, ad identification, valid physical postal address, a working free opt-out for at least 30 days and honoring requests within 10 business days. The current confirmation has no postal address. Review classification and any required additions promptly. Review invitations before sending them. See the [FTC CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business).
- **Visitor-facing copy.** Review the [privacy policy](src/pages/privacy.astro), [terms](src/pages/terms.astro), [form](src/components/Panels.astro), [confirmation](email/confirmation.js) and [FAQ](src/examples.js) together. Consider how changes are communicated, assent to terms, use of third-party logos, product claims and [New York GBL §349](https://www.nysenate.gov/legislation/laws/GBS/349). A link to terms does not document affirmative acceptance.

## Before marking the review complete

Keep reviewer correspondence, identities and decisions in private records. Resolve the questions above, incorporate any changes, update each revision date as needed and record the reviewed version. The [release log](todo.md#website-policy-release-verified-on-2026-12-19) records checks of the public links with and without JavaScript. Verify the reply and removal process separately with an authorized test address. Never test removal on a subscriber.
