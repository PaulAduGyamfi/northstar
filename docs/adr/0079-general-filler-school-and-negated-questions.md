# ADR-0079 — The general form filler may fill Paul's school, and his own answer to a question with a "not"

**Status:** Accepted by Paul on 2026-12-18 ("Yes, accept both", in the agent's session; NS-539, #1361). Proposed · **Date:** 2026-12-18

Amends ADR-0034 items 3 and 4, for these two cases only. NS-497 builds it.

## Context
ADR-0034 item 4 makes any label with a negation `none`, and refuses any option with one: a saved
answer to the plain question would say the opposite. But Northstar also hid those questions from
Paul, so a required one could be filled by nobody. Two common ones aren't about a saved answer at
all: "Which university did you last attend? … if your school is not listed", and a consent question
ending "will not impact your candidacy". Paul agreed on 2026-12-18 that Northstar should fill the
first from his profile and ask him the second.

## Decision
1. The key menu gains `education:school`: the newest school in the current resume import, or none
   when the profile doesn't say which is newest (a missing end date is "not stated"). Code picks it; the `form-map` route never sees it.
2. It fills only a label that is the school question as a whole (`asksLatestSchool`), in a text box
   or as the one dropdown or radio option naming the school. It never picks "Other". A question
   about the present alone ("Current university") is Paul's: the profile can't say he is enrolled.
3. A question with a "not" is asked of Paul on the application page. Only his own answer for that
   application fills it, while the wording and the whole option list are unchanged. He may pick an
   option with a "not". Settings and banked answers still never reach one, and the
   drafter is never offered one.
4. Such a question's list of up to 100 choices is offered whole or not at all, so a consent question can't reach
   him with its "no" missing.
5. The Gate checks both again from storage. Neither counts as "Your profile only" (ADR-0050), and
   neither is ever a later page's value. Disguised labels and options stay refused.

## Alternatives considered
- Keep refusing: every form with such a required question stops for good.
- Loosen `isNegatedQuestion`: refused. It guards every saved answer.
- Pick "Other" when the school isn't listed: refused. That is Paul's call.

## Consequences
Wordings of the school question outside the fixed patterns go to Paul, as before.
