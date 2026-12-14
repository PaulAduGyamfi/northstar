# Northstar design guide

Use **[Daylight](../../DESIGN.md)** for the current interface. The [component rules](tokens.md) cover color, type, layout and motion. See the [product map](../../PRODUCT.md) for navigation and the [UI requirements](../requirements/12-ui-ux.md) for acceptance criteria.

| Current reference | Implementation |
| --- | --- |
| Navigation, theme and feedback | [App shell](../../apps/web/src/app-shell.tsx), [tabs and More](../../apps/web/src/pill-nav.tsx), [theme switch](../../apps/web/src/theme-switch.tsx) |
| Activity and Jobs | [Activity](../../apps/web/app/page.tsx) shows what needs attention. [Jobs](../../apps/web/app/jobs/page.tsx) owns scan status and manual checks. |
| Career DNA | [Report components](../../apps/web/app/career-dna/) include the strength radar, required skills by job, role details and next steps. |

## Earlier directions and prototypes

The [research brief](research-brief.md) informed the original UX-000 comparison. Momentum was chosen in [ADR-0009](../adr/0009-ui-direction-momentum.md). [ADR-0058](../adr/0058-daylight.md) records the move to Daylight. The mockups below use the same sample day and preserve the earlier navigation and interaction concepts.

| Direction | Mood | Files |
|---|---|---|
| **A · Mission Control** | Calm, warm-dark command center. Keyboard-first, with a dense intent-preview queue and a live activity log. | [a-mission-control.html](mockups/a-mission-control.html) · [png](mockups/a-mission-control.png) |
| **B · Momentum** | Energetic and game-like. Swipe card stack, weekly ring, quests, an "agent crew" chat. | [b-momentum.html](mockups/b-momentum.html) · [png](mockups/b-momentum.png) |
| **C · The Daily Edition** | Editorial. Your search as a morning paper, with prose rationales and dispatches. | [c-daily-edition.html](mockups/c-daily-edition.html) · [png](mockups/c-daily-edition.png) |
| **D · Hybrid** | A's structure and keyboard speed, C's headline lede and italic "why", B's ring, earned celebrations and forgiving streaks. Light theme shown (dark = A's palette). | [d-hybrid.html](mockups/d-hybrid.html) · [png](mockups/d-hybrid.png) · [mobile](mockups/d-hybrid-mobile.png) |

The [NS-107 prototype](prototypes/index.html) uses synthetic data and opens in a browser without a build. Its [UX-002 usability protocol](prototypes/usability-check.md) and [renders](prototypes/renders/) apply to that prototype. Use the validation plan in [DESIGN.md](../../DESIGN.md#validation-plan) for the current app.
