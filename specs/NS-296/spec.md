# NS-296: First-run onboarding on Today, and a polished Queue

Status: done (slices 1, 2, 2b and 3)
Requirements: UX-001 (first run), DSH-003 (what needs you), APR-001 (the Queue), UX-013; issue
#498, parent #493
Rules that apply: `.claude/rules/web.md` (shell, plain words, phone width), ADR-0009 (tokens)

## Why
Paul: "it needs to be easy to use. it should be made for a nontechnical person, so no jargon
that they question the meaning of and no clutter." The first screen a beta user sees is Today. Right
now it opens with "Sign out" and "Add a passkey", has a "Turn on notifications" button next to a
puzzling "Turn off here", and lists three "not set up yet" rows for features that don't exist yet.
Nothing on it says what to do first. `GET /setup` (NS-297, #506) already answers the seven
first-run facts, and `setupChecklist` / `runningLine` (`src/setup.ts`) already word them: no page
shows them yet. The Queue ("Waiting for your OK") is the page a user lives on, and it shows every
request with every control at once.

## Behavior
### Today (slice 1)
- First, one line says whether Northstar is running (`runningLine`).
- Until everything is set up, a "Get started" card lists what's left (`setupChecklist`), in order,
  each with its title, why, and one next step: a link to the page, or the command to type, shown
  whole so it can be copied. When nothing is left, the card isn't shown. If `/setup` can't be read,
  the card says `SETUP_UNREADABLE` instead of a list.
- "What needs you" keeps only what is built: "Waiting for your OK" and "Needs your hands". The
  three "not set up yet" rows are gone.
- "Sign out" and "Add a passkey" move off the top into a quiet "Your account" card at the bottom of
  Today.
- Notifications are one control: a line saying whether they are on in this browser, and one button
  that does the right thing ("Turn on notifications" when off, "Turn off notifications in this
  browser" when on).
- The nav's hidden "you are on <page>" words no longer widen the page: the page never scrolls
  sideways at 320 or 390 wide with a "More" page open.

### The Queue (slices 2–3)
- One decision at a time by default: what it is, who it's for, "Approve" and "Not this one", with
  details behind "Show details". Approving several at once stays available, out of the way.
- Compact rows for the rest of the list, a clear card hierarchy and a calm empty state.
- Keyboard: approve, "not this one" and undo from the keyboard, with a visible focus ring; every
  "Show the …" view has the same buttons in the same places.
- Undo, the two-minute window and every API call stay exactly as they are.

## Acceptance criteria
- [x] Today shows the running line and the checklist from `GET /setup`, links each page step, shows
  each command whole, hides the card when nothing is left, and says `SETUP_UNREADABLE` when it
  can't be read (tested helpers, no browser).
- [x] `todayCounts` has no "not set up yet" rows.
- [x] The notifications control is one button whose words follow the browser's state (tested).
- [x] The nav's hidden words can't widen the page: a test in `src/phone.test.tsx` holds the CSS rule
  and a screenshot check shows `scrollWidth` ≤ the viewport at 320 and 390.
- [x] The Queue: one decision at a time with "Approve" / "Not this one" / "Show details"; the
  keyboard flow is tested; the empty state is calm.
- [x] The banned-word, shell, nav and phone tests still pass; no assertion is loosened. "handoff" and
  "tier" join the banned list.
- [x] Before/after screenshots at 1280 and 390, and an old/new wording table, in each PR.

## Slices (one PR each, under ~300 lines)
1. Today: running line, "Get started" checklist, "What needs you" without the unbuilt rows, "Your
   account" card, one notifications button, the nav's hidden-words fix.
2. The Queue: one decision at a time, compact rows, calm empty state.
2b. Who each request is for: `readQueueNames` (`packages/db`, read-only, candidate-scoped) reaches
   each request's application through its own stored row, and `GET /approvals` gives `jobTitle` and
   `company` (posting text, null when unknown), shown as "For <title> at <company>".
3. The Queue's keyboard flow and the same buttons on every "Show the …" view; "handoff" and "tier"
   banned (if not already done in an earlier slice).

### Slice 3: keys and focus
- Keys work only on the page and only where a button does the same: `a` Approve, `n` Not this one
  (opens the reason box and puts the cursor in it), `u` undoes the newest choice still undoable,
  `j`/`k` or the arrow keys move between the rows, and Enter on a row is its "Look at this one".
  "Keys: a approve, n not this one, u undo" is said under an open card.
- `queueKey` (plain code, tested) refuses a key while typing in a field, held down, with Ctrl, Cmd
  or Alt, mid-composition, while a choice is going through, with the reason box open, inside
  "Decide several at once", on a Next up card, and on a notification's request Paul hasn't opened.
  `a` and `n` also need focus on the card itself (its heading or a button on it, where "Show it" and
  "Look at this one" put it), so a key never decides the card's request while focus is on a row.
- A notification's request now waits behind "Show it" like any other, for a click as for a key, and
  "Decide several at once" no longer starts with it ticked.
- Focus: after a choice, the next card's "Show it" (or the empty line); after "Show it" or "Look at
  this one", the card's heading; after an undo, the restored card's heading.
- A decided request leaves the card at once, before the list reloads, and the Queue keeps its undo
  button on screen after the last request is decided.
- Every "Show the …" view has its buttons in one row, in the same order (Show or Hide, then Edit);
  "Save the edit" is no longer a main button, so Approve stays the card's one.

## Failure modes
`GET /setup` not answering never blocks Today: the card says it can't check, and the rest of the
page renders as before. Every page keeps its `CantReach` line when the API doesn't answer. Approve,
reject and undo keep their confirmations and API calls exactly as they are.

## Observability
Slices 1 and 2: none new (wording and layout only); decisions already write their events and feed
lines. Slice 2b: an `approvals.names` span with `northstar.approvals.asked` and
`northstar.approvals.named` (counts only), and `northstar.approvals.names_error` on the request's
span when the names can't be read (the error's class only). Names never go into a span or event.

## Out of scope
New `/setup` facts, new API endpoints, and the interviews, follow-ups and growth counts (they come
back to "What needs you" when those features are built).
