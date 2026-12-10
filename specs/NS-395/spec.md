# NS-395: Read the confirmation from the text the browser shows, not the saved HTML

Status: approved (autonomous lane, ADR-0016)
Requirements: APPLY-002, RES-* (fail small: a doubtful ending is a handoff, never a silent "submitted")
Parent: #822 (from #821, option A; Paul chose option B there). Rules: `.claude/rules/gateways.md`,
ADR-0002, ADR-0007.

## Why

NS-387 made the confirmation markers read only visible words, by scanning the saved HTML
(`page.content()`) for elements a person never sees. Its third security review still found gaps
that no HTML scanner can close for good: a page script can put raw text into the DOM that
`page.content()` keeps unescaped (a comment holding `-->`, a style whose text holds `</style>`),
and older Chromium builds keep `</template>` inside attribute values. The browser itself already
knows what it shows: `innerText` leaves out scripts, styles, templates, comments and text CSS
hides.

## Behavior

- The deterministic driver's page after submit (`PageState` of kind `page`) also carries
  `visibleText`: `document.body.innerText`, read in the page right after the HTML and before the
  screenshot, capped at 200,000 characters. An answer that isn't a string reads as no text (the
  page's own script runs alongside the reader, so its answer is checked, not trusted).
- Every adapter's `isConfirmation` takes `{ url, visibleText }` and reads its words through
  `shownText` (lower-cased, whitespace folded). The rules themselves are unchanged: Greenhouse and
  SmartRecruiters need their path and the words; Lever and Ashby keep their looser rules (neither
  can submit yet).
- `pageText` has no caller left, so it goes, with its tests. The proof still stores the HTML as
  before (`confirmationHtml`).
- The general filler's driver isn't touched: it recognizes no confirmation (every ending is a
  handoff).
- A page script could still write the words visibly; that is a page showing them, which is what a
  marker reads. Recording a real confirmation is #794 item 8 (Paul's).

## Acceptance criteria

- [ ] On a real Chromium, text a script writes into a comment, a style or a template, and text CSS
      hides, is not in `visibleText`; visible words are.
- [ ] A `/confirmation` page whose visible text lacks the words is not a confirmation, whatever
      its HTML holds.
- [ ] A `/confirmation` page with the visible words is a confirmation.
- [ ] A non-string `innerText` answer and an over-long one are handled (no text; cut at 200,000).
- [ ] The existing driver, submit and beta tests still pass.

## Out of scope

Lever's and Ashby's OR rules, recording real pages, and the generic recognizer. No migration.
