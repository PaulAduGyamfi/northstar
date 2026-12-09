# Northstar web design

Northstar is an operations tool for one job seeker, used for quick checks on a phone and longer review at a desk. Since NS-366 (issue #746, ADR-0045) its look is Paul's obsidian dark: high contrast, mobile first, with a responsive desktop. It supersedes the Apple-inspired neutral look this file described before, ADR-0009's B · Momentum tokens and ADR-0038's calm blue.

Use one dark theme. The canvas is #0D0D0F; cards and rows are #141417; pill and segmented tracks are #18181C; a hovered or active row is #1E1E24; the chosen segment is a raised #26262C pill with white words. Hairlines are 1px of 8% white. Status colors: green #34C759 for sent or active, the same green with a pulse for being sent, cyan #38BDF8 with a pulse for in the queue, amber #F59E0B for needs you, and grey #8E8E93 words on #1C1C20 for closed. Color never replaces a written status. The main button is a near-white pill with near-black words; links are soft blue.

Use Inter, bundled with the app (never downloaded at build time), with tabular numbers for every count and time. Section headers are 22px, 600, tracking -0.02em. Body text and row titles are 15px, subtitles 13px and meta 12px, Paul's own sizes: nothing should look jumbo (Paul, 2026-12-09, replacing NS-328's large-type floor). Keep every control at least 44px tall, keyboard focus visible and contrast AA.

Navigation is a floating glass dock at the bottom of every page: a rounded pill at 80% of #1C1C20 over a blur, with a 10% white edge and a deep shadow. It holds three tabs, Activity, Applications and Account, then More for To approve, Jobs, Inbox, Interviews, Grow, Career DNA and Status. Content keeps room above the dock. Icons are Lucide, decoration only beside their words.

Activity shows the newest matched jobs, then a Sent · In queue · Needs you switch with counts, then one row per application. Applications has a List (status chips and a search box) and a Live view of the applications Northstar is working on right now. A row or a live mark opens a peek drawer with the application's real steps and only the actions the API supports. Account gathers Paul's agent settings and links to the rest of Settings.

Motion is small and real: a queued status pulses, live marks float gently and the drawer slides up, all inside the one prefers-reduced-motion: no-preference block. Never show synthetic progress or a number the API doesn't give. Keep the approval boundaries, error recovery, unknown states and empty states. Preview data is synthetic and read-only.

Build new screens from the shared pieces in `apps/web/src/ui.tsx` and `src/segmented.tsx`, styled with Tailwind on the tokens (`app/tailwind.css`'s theme holds only Northstar's tokens).
