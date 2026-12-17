# NS-466: Read Ashby checkbox questions found by their field path

Parent: #794 (fill-only round of NS-459, #1169). Issue: #1183.

## Why

Plaid's Ashby form stopped at `not_a_form` (`unreachable_field`). Three diagnostics on its public
application page (2026-12-17, read-only, structure only) show why. Its three required checkbox
questions don't have one shared name per question:

- each box is named by its option's own words ("San Francisco HQ"), so two questions offering
  the same offices share names;
- each box's id changes on every load;
- the question is a plain `div` (no Ashby class) holding `data-field-path` (the same on every
  load) and `data-field-entry-id`, with the checkbox fieldset as its only child to answer; the
  fieldset's title has the required mark and its `for` names that path.

The reader only knew checkbox groups under one shared name of their own, so it counted every box
as unreachable and refused the page.

## What changes

1. `collectAshbyPage` reads that shape as one `checkbox_group` with locator `path:<field path>`
   (`readPathCheckboxes`), only when all of these hold: the holder is the page's one element with
   that path and not an Ashby field entry; it holds nothing to answer outside the fieldset; the
   title's `for` is the path; every box is a checkbox with exactly one label of its own whose
   words are its name; no two options say the same words. Anything else stays unreachable.
2. `ashbyChoose` and `ashbyValueOf` find such a question by its path and its boxes by place in its
   one checkbox fieldset, under the existing rules (size must equal the approved one, only that one
   box ticked, read back before the press).

What fills it is unchanged: a required checkbox question no setting answers stops as
`unmapped_required` with its label, a question only Paul can answer.

## Tests

`ashby-collect.test.ts` (real Chromium, synthetic page built like the recording): both questions
read by path; five other shapes refused; the approved box ticked and read back; a question of
another size touched nothing.

## Also: NS-465's title search (outside the plan)

Re-running fill-only after NS-465 showed its title search finding nothing on Google's live posting:
Google puts about 1 MB of inline styles before its `<title>`, past NS-465's 256 KiB cap. The search
now reads up to the page's own `</head>` or `<body` (still forward scans only), and the 256 KiB cap
applies only to a page that marks neither. Tests: a title deep in a large head is read; a title in
the body is not; the existing tests are unchanged.

