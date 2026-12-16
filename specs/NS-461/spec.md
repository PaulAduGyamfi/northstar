# NS-461: Say why a page read is not a form

Status: in progress (#1173)
Parent: #794 (found by NS-459's fill-only run, #1169)
Requirements: OBS-001, RES-013

## Why

After NS-460, both Ashby postings in the fill-only run (Vanta, Plaid) open in time but stop at
`prepare` with `not_a_form`. Ashby's public API lists both postings as open. The read gave no
reason why it refused the page.

`readGenericPage` answers a bare `not_a_form` for at least eight different causes:
- the reader found no form;
- one of the reader's checks refused the form's shape (Ashby's or the general reader's problem
  codes);
- the page ended on another host;
- the page ended on another posting;
- the form posts elsewhere;
- the driver refused the URL;
- the page's own script left the apply host.

The driver puts the reader's code on a span, which neither the fill-only table nor Paul can see.
Without it, each `not_a_form` costs a separate diagnostic run, for every site type.

## Behavior

- Every `not_a_form` read gives `why`, one fixed code (`NOT_A_FORM_WHY`):
  - a reader problem code (`GENERIC_READ_PROBLEMS`, `ASHBY_READ_PROBLEMS`) or the driver's own
    form check (`FORM_PROBLEMS`: a dropdown it can't fill, no single submit);
  - `off_host`: the page ended on another host;
  - `other_posting`: the page ended on another posting on the same host;
  - `posts_elsewhere`: the form's action is on another host;
  - `refused`: the site answered the page with a 4xx (`PostingRefused`);
  - `left_host`: the page's own navigation left the apply host;
  - `other_page`: another page, with no code on the list.
- `why` travels beside the answer, never in it, so every caller's `GenericRead` stays the same:
  `readGenericPage(ports, input, notes?)` sets `notes.why`. The driver gains an optional
  `pageProblem()`, the reason its last `open` answered another page (reset on each open).
- `readGenericPage` puts `why` on its `apply.generic_read` span (`northstar.apply.read_why`).
- The `package.needs_human` codes and basis are unchanged, so nothing stored changes.
- The fill-only command passes its own `notes` to the read and prints `why` in the row's cause
  column (`not_a_form` with cause `no_application`, say).

## Acceptance criteria

- Each `not_a_form` path in `readGenericPage` answers its own `why` (tests, one per path).
- The driver's `pageProblem()` names the reader's problem, and clears on the next open (a
  fake-page test).
- A fill-only row for a prepare stop shows the read's `why` as its cause (a worker test).
- Never a URL, host, label or page text: codes from fixed lists only.
- Re-run fill-only on the two Ashby jobs and fix what `why` names (a follow-up issue if needed).

## Failure modes

- A code outside the fixed lists is never passed on: `readGenericPage` checks `why` against
  `NOT_A_FORM_WHY` and drops anything else to `other_page`.

## Observability

One new span attribute, `northstar.apply.read_why`, holding a fixed code only.

## Out of scope

- Fixing what the codes show. That is its own issue, with a test.
- Storing `why` in `package.needs_human`. That would change the event's basis, and with it what
  Paul sees.
