# Northstar Daylight

The main question on a phone is “Do I need to do anything?” At a desk it becomes “Why this job, and what will be sent?” Keep those questions visible through the same navigation and vocabulary. Daylight replaces the earlier visual directions. See [ADR-0058](docs/adr/0058-daylight.md) for the change from the earlier interface.

## From the reference board

| Reference | Design decision |
| --- | --- |
| Blue discovery screens and social collage | A sky illustration leads into a short row of four labeled, tappable shortcuts. Keep the selected destination visible when the user drills down. |
| Soft app icons and suitcase character | A tilted four-point star with an oval-eyed smile. Use the SVG in chrome and the larger illustrations on sign-in and Activity. Give the words the quiet left side of the landscape. |
| Chat and shopping layouts | One prominent action per decision, inset secondary tools and short groups of related items. Keep blur on navigation and out of text-heavy content. |
| Internship list | Place the employer above the prominent role title, then location, work arrangement and available posting age. Never infer missing pay, location or recency. |

## Career DNA

Use Career DNA's lilac backdrop across all pages, with its matching dark-theme tint. Keep cards and state colors distinct from this shared field. A slow-moving glass orb marks the profile. Its glow has no numerical meaning. Center the strength chart on the page, keeping the three levels equally spaced. Draw the current report in solid indigo and the previous report in dashed pink. Let readers turn the comparison off. Keep every level and its evidence count available in text.

The role rings show the percentage of must-have requirements covered across each role's jobs. A missing percentage appears as a dash. In the job chart each column represents a single posting in fit order. Label each column with its employer mark or initial. Include only jobs with a positive requirement total and a valid matched count. Use one scale for matched requirements above the line and missing requirements below. Show the selected employer, title, job fit and both counts together. Support touch, keyboard and previous or next controls.

Open the full role, change history, growth ideas and resume suggestions on request. Keep the route useful with a first report, partial data or a failed read. On phones, put the profile above the radar and stack the remaining sections. Respect reduced motion throughout.

## Interaction plan

1. **Enter.** Give a returning user a labeled key field and a passkey option where supported. Explain key handling. Keep validation close to the field.
2. **Orient.** Activity states the sending mode. Show separate links for strong matches, queued work, sent work and decisions. Keep a missing count distinct from zero. Keep review or setup prompts ahead of discoveries.
3. **Discover.** Show up to three recent matches ranked by freshness and fit together. Let the user continue to Jobs, inspect fit evidence and open the original posting. Keep an explicit route to add a posting. Put **Check now** and **Scan details** on Jobs and Activity. Show the board result and the 30-day Gmail alert search separately.
4. **Review.** Applications supports search, counted filters and detail inspection. Preserve keyboard focus, review locks, undo windows, approvals and the user's sending rules. Never turn opening a row into a decision.
5. **Manage.** Account groups personal information and automation controls. Keep Activity, Jobs, Applications, Review and Inbox in that order across the mobile dock and desktop header. Put Account and system status in the header. Pair Interviews with Messages and Growth plan with Career DNA.

## Progressive disclosure and feedback

- Activity opens with the current mode, shortcuts, urgent tasks and up to three fresh matches. Expand one group at a time for applications, weekly results, history or setup. Keep pending decisions and time-limited undo outside the folds.
- Use the same **Needs your attention** list on Activity and Status. Hide the empty list on Activity. Pair a linked application or fix with named actions for retry, stopping and taking over. Keep the icon legend and accessible names.
- Give the employer mark a permanent slot on both themes. Use the exact locally available publisher icon first, the session-only company logo proxy next and an initial if neither succeeds. Never pick a similar-looking company by fuzzy name.
- Keep the role and employer on separate lines. Show job fit out of 100 in a clockwise ring beside the role. Use a semicircular gauge and the match description on job pages, application pages and application previews. Distinguish an unscored job from a score of zero.
- Use a small colored Northstar beside the written application state. Show the estimated next check in local time only when the scheduler can support it. Waiting for pickup counts as queued work.
- Application details open in a centered dialog with actions beside the main content on desktop and a bottom sheet on phones. Close with the close control, Escape or the backdrop. Keep the chronological **What happened** list collapsed initially. Keep required answers, warnings and the primary handoff action visible.
- The queue uses a bright yellow (#FFDF00) filled star as its only priority marker and a circled minus to request removal. Use 44px targets and accessible names. Keep confirmation and undo in words.
- The Review badge counts pending requests, site steps and other blocked applications. Show an unknown count when a read fails. The Jobs dot marks unseen matches in this tab. The Inbox dot signals a proposed status change. Keep system status in words.
- Show the star over a page skeleton while loading. Delay the compact indicator for slow actions by 450ms. Background polling remains quiet. Reduce motion to static feedback when requested.
- On Jobs, show the smiling Northstar and a 4.8-second radar sweep only during a confirmed scan. The logos come from the current results and illustrate the search. Keep status in words, let people pause the artwork independently and return to a compact summary when the check ends.
- Start score and chart animations when they first enter view. Pause offscreen and hidden-tab motion, then resume from the same position. Keep the final numbers and chart values readable with reduced motion.

## Why these choices

[Nielsen Norman Group’s usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) describe visibility of system status, recognition and user control. Expose the current sending mode before asking the user to inspect a queue. Let people return to Jobs directly from a detail screen.

[Lindström and colleagues, Nature Communications (2021)](https://pubmed.ncbi.nlm.nih.gov/?term=A+computational+reward+learning+account+of+social+media+engagement) found that social rewards shaped posting behavior. That study concerned social media, so its application here is a design judgment. Use finite updates, transparent recency and feedback on actual decisions. Avoid popularity metrics, manufactured urgency and rewards for repeated checking. Keep unsuccessful outcomes neutral.

[Elliot’s review of color psychology (2015)](https://pmc.ncbi.nlm.nih.gov/articles/PMC4383146/) emphasizes context and limits in the evidence. The references motivate sky blue and periwinkle. Legibility determines the darker foregrounds. Keep green for positive status, amber for attention and gray for closed work. Decorative icon colors carry no status on their own.

Use [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [enhanced target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) as separate checks. Aim for 44 × 44 CSS pixels on standalone controls. Validate focus, reduced motion, zoom, long employer names and error states separately.

## Validation plan

Give a job seeker a simulated account. Ask them to identify the sending mode, find work needing review, explain a match, filter submitted roles and find the pause controls. Record the first tap, completion without help, mistaken assumptions and unintended actions. Prioritize any misunderstanding about sending over speed. No participant study has been run.

See [tokens and component rules](docs/design/tokens.md) and [UI requirements](docs/requirements/12-ui-ux.md).
