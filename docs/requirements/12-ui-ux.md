# 12 — UI / UX

Product owner (2026-11-24): the UI must be **easy to read, understand, navigate and use**, and **not boring at all**. A boring UI defeats the point: we are making applying less work and less tedious while getting better results than applying by hand.

The current visual direction is [Daylight](../../DESIGN.md). This catalog includes targets such as a command palette and compact queue. See the [product tour](../../README.md#product-tour) for current screens and shortcuts.

## Process
| ID | Pri | Phase | Requirement |
|---|---|---|---|
| UX-000 | M | P0 | Use the supplied visual references and cited UX research. Keep the rationale in DESIGN.md. |
| UX-001 | M | P0 | Verify sign-in, Activity, Jobs, Applications, Account and approvals on phone and desktop. |
| UX-002 | S | P1 | Lightweight usability check: the product owner completes 5 core tasks on the clickable prototype without help (approve a batch, find why a job was skipped, change comp floor, see what failed, log growth progress). |

## Usability requirements
| ID | Pri | Phase | Requirement |
|---|---|---|---|
| UX-010 | M | P1 | **Answer “what needs me right now?” within three seconds** of opening Activity. Surface a priority action, handoffs and blocked work. Keep board checks on Jobs. |
| UX-011 | M | P1 | **One click per application or fewer** for routine decisions. Batch eligible items in **More → To approve**. Use `J`/`K` to navigate, `A` to approve and `N` for **Not this one** on an eligible focused card. Use `U` when undo is available. Notifications open an individual request for review. |
| UX-012 | M | P1 | **Command palette** (`Ctrl/⌘ K`) to jump anywhere or do anything (paste a job link, change a setting, pause auto-apply). |
| UX-013 | M | P1 | **Navigation** with ≤ 8 top-level sections, consistent placement, readable labels (no unexplained jargon or icons without labels). |
| UX-014 | M | P1 | **Explain-why everywhere:** every score, skip, grade and status has a one-click "why" with evidence (ties to OBS-003, MAT-002). |
| UX-015 | M | P1 | **Live but calm:** real-time activity is visible (feed, progress, counters) without notification noise. Motion is purposeful and respects `prefers-reduced-motion`. |
| UX-016 | M | P1 | **Undo over confirm:** reversible actions use undo toasts instead of confirmation dialogs. Irreversible ones (submit, send) use clear, specific confirmation or the approval queue. |
| UX-017 | M | P1 | **Preferences.** Put target roles, compensation, locations and automatic approval rules in Account. Put operational pause controls in **More → Status**. Offer inline edits where useful (SRC-017). |
| UX-018 | M | P1 | **Responsive PWA:** approve, edit an answer, and check status fully on mobile. |
| UX-019 | M | P1 | **Accessibility:** WCAG 2.2 AA contrast, full keyboard support, visible focus, screen-reader labels, light and dark themes. |
| UX-020 | M | P1 | **Status vocabulary** is consistent everywhere (one color and label per application state, matching the state machine in 03). The labels, in everyday words: Found, Getting ready, Waiting for your OK, Sending now, Submitted, Needs your hands, Interviewing, Offer, Closed (Paul, 2026-12-03, on #656: "Queued", "Awaiting you" and "Submitting" read as system words). |

## Engagement and motivation requirements (not boring)
| ID | Pri | Phase | Requirement |
|---|---|---|---|
| UX-030 | M | P1 | Show useful counts and recent outcomes. Keep the discovery list finite. |
| UX-031 | M | P1 | **Delight moments** at meaningful events (application submitted in the first hour, interview booked, milestone shipped, cert passed). Tasteful, short, skippable. |
| UX-032 | M | P1 | **Emotionally safe framing** (ties to DX-016): rejections are shown as data feeding the diagnosis, never as a wall of red. Leading indicators are celebrated. No shame mechanics (e.g. no "you broke your streak!" guilt). |
| UX-033 | S | P2 | **Personality:** a consistent voice in microcopy (confident, warm, brief) and a visual identity that feels premium and alive, not a generic admin dashboard. |
| UX-034 | S | P2 | **Weekly recap** as a beautiful, shareable-to-self summary (DSH-005, DX-014). |

## Daylight

| ID | Pri | Phase | Requirement |
|---|---|---|---|
| UX-040 | M | P1 | Use the shared [Daylight palette and components](../design/tokens.md). |
| UX-041 | M | P1 | **Review lock:** cards with new narrative answers, below-line confidence, a first-time form, or any provenance warning **can't be swipe-approved**. A swipe opens the card for review instead. Only reused or high-confidence packages can be approved with one swipe or key. |
| UX-042 | M | P1 | **Planned compact queue.** Offer a denser view of the same queue for high-volume days. Keep the keyboard controls in UX-011 and remember the last view. |
| UX-043 | M | P1 | **Non-drag alternatives:** every swipe has a visible button and a key (WCAG 2.2 SC 2.5.7). Every journey move has a menu. |
| UX-044 | M | P1 | Use brief feedback for milestones and quiet updates for routine work. |
| UX-045 | M | P1 | **Forgiving progress:** weekly targets, rest days banked automatically (default 2/week), slow decay instead of resets, a "minimum viable day" (approve 1 thing or 15 min of growth). No loss or shame copy anywhere. |
| UX-046 | M | P1 | Use the friendly star for orientation. Keep review and approval copy direct and factual. |
| UX-047 | S | P1 | **Fresh-first power hour:** queue sorted by freshness × fit (SRC-013), with "posted N min ago" as the most prominent tag on every card and push notification. |
