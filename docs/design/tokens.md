# Daylight component rules

Use [DESIGN.md](../../DESIGN.md) for flows and evidence. The shared CSS properties in `apps/web/app/globals.css` are the palette source for Tailwind and plain CSS. Default to light. The moon and sun control switches the entire document and native controls. The `ns_theme` cookie remembers the choice.

## Night mode

Use #101627 behind #192239 surfaces, #F3F7FF primary text and #B5C5E0 metadata. Place #101E39 labels on #B3CEFF primary actions. Keep company marks on white. Use an 8px #FF526F dot in dark mode and #D82142 in light mode with a surface ring and an accessible description.

## Measured light mode foreground and background pairs

| Use | Text | Surface | Contrast |
| --- | --- | --- | --- |
| Canvas | `--ink` #101e39 | `--bg` #f4f8ff | 15.56∶1 |
| Card | `--ink` #101e39 | `--surface` #ffffff | 16.58∶1 |
| Metadata | `--muted` #50617b | `--surface-2` #eff4fc | 5.70∶1 |
| Link | `--iris` #244acc | `--surface` #ffffff | 7.18∶1 |
| Primary | `--on-action` #ffffff | `--action` #122449 | 15.28∶1 |
| Selected tab | `--on-accent` #153c9c | `--nav-active` #e1edff | 8.23∶1 |
| Queue | `--sky` #1258a4 | `--sky-wash` #e1f1ff | 6.16∶1 |
| Sent | `--success-text` #086545 | `--success-wash` #dbf8ec | 6.31∶1 |
| Attention | `--coral-text` #903c08 | `--coral-wash` #fff0dc | 6.61∶1 |
| Closed | `--closed` #495a74 | `--closed-wash` #e8eef6 | 6.00∶1 |

The ratios apply to flat fills. Inspect text over imagery and translucent surfaces at each crop. Keep navigation focus visible and pair all statuses with words.

## Job fit

Use `JobGrade` for a single job's fit. The ring and gauge share six gradients from the `--fit-*` tokens. Use rose below 40, peach from 40, honey from 60, indigo from 70 (`lime` tokens), teal from 80 (`mint` tokens) and emerald from 90. These ranges only control presentation. Preserve the scorer's assessment when a preference, missing check or dealbreaker changes the result.

Keep the number in `--ink` and provide a spoken description. Show zero on an empty track and use words for a missing score. Draw the clockwise ring at its final value on the first render. Motion adds a glint to the ring and a needle sweep to the detail gauge over 890 ms. With reduced motion, show the final state immediately.

## Application status

Use bright fills for the small Northstar and orbit outline. Pair each with written status in the corresponding text color. Keep the brief tilt and bounce off when reduced motion is enabled. The yellow priority star stays distinct.

| State | Mark | Light text | Dark text |
| --- | --- | --- | --- |
| Sending | `#00e49a` | `#00734d` | `#3ef9b5` |
| Preparing | `#00b7ff` | `#0759cb` | `#5edaff` |
| Needs you | `#ff9616` | `#ad4200` | `#ffb137` |
| Waiting for pickup | `#a176ff` | `#6833c9` | `#c9aaff` |

## Career DNA

Use the `--dna-*` properties in [globals.css](../../apps/web/app/globals.css) for the report. Keep the page backdrop, chart discs and shadows local to Career DNA. The orb is decorative. The solid current outline and dashed previous outline must remain distinguishable without color.

| Role | Light | Dark |
| --- | --- | --- |
| Report canvas | `#f5f5fe` | `#111426` |
| Current report | `#5962ed` | `#929cff` |
| Previous report | `#dc41ad` | `#ff83d6` |
| Evidence action | `#5547d9` | `#6355e5` |

Keep the evidence table reachable from the radar. The job chart uses a separate legend with matched counts above the baseline and missing counts below. Show the employer, role and counts in text for the selected job. Provide a keyboard control and previous and next buttons alongside pointer selection.

## Composition

- Use locally bundled Plus Jakarta Sans for the wordmark and headings, Inter with tabular numbers for work. Use 15px body text, 13px secondary text and 12px minimum metadata. Section headings use 19px. Page titles use 23–26px and illustrated headers stay under 30px. Let long labels wrap.
- Use 4px spacing increments. Group related rows on white, with light dividers and 20px outer corners. Use 30px corners for the sky scene. Reserve pills for actions and filters. Give status and fit independent space.
- Use Lucide beside labels. Prefer an exact bundled employer logo, then the authenticated proxy, then an initial. Keep the employer name in text. Use the Northstar SVG at the header and install surfaces. Give the mascot no operational meaning.
- Below 860px use a bottom dock with safe-area clearance. Keep the header sticky except on short landscape phones. Reserve scroll space above focused controls and below the last row. At 320px verify that all five labels fit and thumb targets remain reachable.
- Use 16px default card padding through 520px and 24px above. Text fields, selects and text areas use at least 16px on phones and coarse pointers to avoid focus zoom. Keep 44px targets for grouped actions and disclosure controls.
- Share AppShell, StatusPill, RowList, ListRow, Monogram, SectionHeader, PillLink and Segmented. Scope special illustration crops to the welcome and Activity areas.
- Use a filled `#ffdf00` star for a prioritized application and a circled minus for removal. Keep their accessible names, the star’s pressed state and the removal confirmation.
- Keep feedback proportional. A routine update changes the status line. A completed milestone can have a brief acknowledgment. Do not use celebratory overlays for submissions. Respect reduced motion.
