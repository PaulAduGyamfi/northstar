# Design tokens & components — B · Momentum (ADR-0009)

Source of truth for the UI. Implemented as CSS variables plus a Tailwind theme in `packages/ui`. Reference mockups: [b-momentum.html](mockups/b-momentum.html).

## Color
| Token | Light | Dark (night mode) | Use |
|---|---|---|---|
| `--bg` | `#FFF8F0` | `#121018` | App canvas |
| `--surface` | `#FFFFFF` | `#1C1926` | Cards |
| `--surface-2` | `#FAF6F0` | `#252134` | Inset tiles, stat boxes |
| `--line` | `#F0E9DF` | `#2F2A40` | Dividers, ring tracks |
| `--ink` | `#1B1530` | `#F3F0FA` | Primary text, nav pill |
| `--muted` | `#6C6580` | `#A49DB8` | Secondary text |
| `--coral` | `#FF5A4E` | `#FF6F64` | Warnings, apply ring, fresh highlights (fills only); not the main action since ADR-0038 |
| `--action` | `#2148B8` | `#9DB9FF` | The page's one main button (ADR-0038), with `--on-action` text (`#FFFFFF` / `#121018`, 7:1 or more) |
| `--coral-text` | `#C8302A` | `#FF8A80` | Coral used as text (AA-safe on `--surface-2`; darkened from `#E0362B` by NS-292) |
| `--lime` | `#B6F24A` | `#B6F24A` | Active nav, completed quests. **Never as text on light backgrounds** |
| `--iris` | `#5B5BF7` | `#8B8BFF` | Agent voice, growth ring, links |
| `--sky` | `#3CC8F0` | `#5ED3F5` | Replies / inbox accents |
| `--success` | `#3D8A00` | `#8FD14F` | Interviews, offers, ✓ (fills and glyphs) |
| `--success-text` | `#357A00` | `#8FD14F` | Success used as text (AA-safe on `--surface-2`, NS-292) |
| `--closed` | `#8C86A0` | `#7D7690` | Closed or rejected. Neutral, **never red** |
| `--handoff` | `#7B4FE0` | `#B18CFF` | "Needs your hands" |
| `--on-accent` | `#1B1530` | `#1B1530` | Text on a lime or coral fill (active tab) |

Application states use one color + icon + label everywhere (UX-020): found (ink) · getting ready (iris) · waiting for your OK (coral) · sending now (sky, animated) · submitted (iris solid) · replied (sky) · screen/interview (success) · offer (success + lime) · closed (closed gray) · needs hands (handoff).

## Typography
| Role | Font | Weight / size |
|---|---|---|
| Display numbers, card titles, headings | Bricolage Grotesque | 800 · 30–36px (`--text-xl`, `--text-display`), tracking −0.02em |
| Section heads | Bricolage Grotesque | 600 · 22px (`--text-lg`) |
| UI / body | DM Sans | 400/500/700 · 18px body, 14–16px small text, never under 14px (NS-328) |
| Stats, times, keys | DM Sans | 400/700. No monospace on any screen (NS-328): nothing may read as a code or a log |

## Shape, space, depth
- Radius: cards 22px · hero card 26px · tiles 14px · chips/nav 999px.
- Spacing scale: 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 (`--space-1` … `--space-8`).
- Type scale: 14 · 16 · 18 · 22 · 30 · 36 (`--text-xs` … `--text-display`; NS-328 raised it so body text is 18px).
- Tap size: 48px (`--tap`), the least height of every button, field, menu item and nav tab (NS-328).
- Shadow: `0 1px 0 #1B153010, 0 12px 30px #1B15300D` (card); `0 20px 50px #1B153022` (hero card).

## Motion
- Default spring: 250–400 ms, slight overshoot (`cubic-bezier(.34,1.56,.64,1)`); exits 180 ms ease-in.
- Ring fills and count-ups animate only on change.
- Haptics on mobile for approve, skip, celebration.
- `prefers-reduced-motion`: springs become 150 ms fades. No flying cards. Haptics stay.

## Celebration ladder (UX-031, UX-044)
| Event | Moment |
|---|---|
| Application submitted | Card flies into the ring and a small coral burst plays. Toast: "Applied N min after posting." |
| Queue cleared | "Queue clear" scene with a quiet summary |
| Reply from a human | Sky pulse on the Journey token |
| Interview booked | Full-screen, once-only celebration. "Prep plan unlocked" card |
| Offer / cert passed / project shipped | Full celebration and a shareable recap card |

Never celebrated: individual swipes, opening the app, settings changes.

## Component inventory (v1)
| Component | Notes |
|---|---|
| `PillNav` | Floating nav on desktop, bottom tab bar on mobile. 5 tabs (Today, Queue, Pipeline, Grow, Inbox) + More/⌘K |
| `CommandPalette` | ⌘K: paste job link, jump, ask "why", toggle settings, pause auto-apply |
| `InputRing` | Two concentric rings (applications, growth hours) toward weekly targets |
| `QuestList` | Weekly quests with progress and banked rest days |
| `JobCard` (hero) | Freshness tag, moat tag, title, comp, fit breakdown tiles, "Why it's a match", actions |
| `CardStack` | Swipe/keys, review lock for cards that need a look (UX-041), progress bar, power-hour mode |
| `CompactQueue` | Dense list view of the same queue (UX-042) |
| `BatchCard` | "These N match your auto-rules. Approve all?" at the end of the stack |
| `HandoffCard` | "Needs your hands (~90 s)" with deep link |
| `CrewFeed` | Agent chat bubbles (Scout, Tailor, Answerer, Inbox, Coach, Planner) with quick actions. Story/Log toggle |
| `JourneyTrack` | Funnel as tokens moving along stages. Closed tokens go to the "Learned-from" tray |
| `FitBreakdown` | Skills · Level · Comp · Location tiles with "why" popover |
| `UndoToast` | Submit undo window countdown |
| `Celebration` | The ladder above, as a single component with levels |
| `HealthDot` | System health status in the nav (RES-013) |
| `DiagnosisCard` | Leakiest stage and hypothesis status (DX-003/004) |

## The finished look (NS-340, issue 661)

Paul, after trying the beta: the UI looked basic and unfinished. Slice 1 adds these, all CSS and
inline SVG in `apps/web` (no dependency), in tokens only, both themes:

- **Depth tokens:** `--line-strong`, `--action-hover`, `--shadow-lift`, `--shadow-press`,
  `--shadow-action`, `--glow-focus`, and the hero wash `--hero-from`, `--hero-to`, `--hero-glow`.
- **Motion tokens:** `--ease-out`, `--duration-fast` (150ms), `--duration-enter` (280ms),
  `--shimmer`. Every transition and animation sits in one
  `@media (prefers-reduced-motion: no-preference)` block; `src/shell.test.tsx` holds it.
- **Components (classes):** links underline softly and solidly on hover or focus; `.link-arrow`
  (a "→" that nudges); `.primary` with a colored shadow and lift; fields and dropdowns with one
  look, a focus glow and a drawn dropdown arrow; `.card` with a hairline edge; `.lift` (a card that
  is a way in rises on hover); `.badge` with `data-tone` `good | warn | info | quiet` and
  `.status-label` as a pill with a dot; `.live-dot`; `.icon` and `.icon-chip` (`data-tone`
  `warn | good`); `.skeleton`, `.skeleton-line` (`data-size` `title | short`) and
  `.skeleton-block`; `.toast`; `.enter` (its children rise in one after another).
- **React pieces:** `Icon` (`src/icons.tsx`: check, clock, alert, arrow, send, hand, inbox,
  calendar, briefcase, sparkle; hidden from screen readers), `CountUp` (`src/count-up.tsx`: the
  real number in the server's page), `Toast` (`src/toast.tsx`: a status message that leaves after
  4 s), and `NavSlide` (`src/nav-slide.tsx`: the nav's lime pill slides from the last tab).
- **Loading:** skeletons in the page's shape, never a spinner (`app/loading.tsx`).
- **Shell:** every page has a top bar (`.top-bar`) with Northstar's mark and name (`.brand`) and
  the nav; on a wide screen it stays at the top, frosted. The page has a soft wash of sky and iris
  over `--bg`. A dashboard page passes `wide` to `AppShell` (`.page-wide`, 1200px).
- **Today's pieces:** a full-width hero (`.up-next`: a mesh of sky, lime and iris, a big sentence,
  `.hero-button` with a glow, and a star picture); tiles with `data-accent` `action | hands |
  success` (a colored top edge, tinted picture, and a small funnel on "Applications sent");
  `.work-rows` (the company's letter in an `.avatar`, a `.journey-bar` with `data-place` 1–7 that
  fills and shimmers, a `.badge`); the activity as a `.timeline` (`.tl-item`, `.tl-icon` by kind
  through `kindIcon`); `button.quiet` (words and a chevron, no box); `.date-chip` on This week; and
  the account in an `.account-menu` behind a round picture. Helpers are in `src/dashboard.ts`.
- **To approve (slice 2):** the request's card stands on the page (no outer card), lifted, with a
  colored top edge, the kind's picture (`KIND_ICONS`, `src/approvals.ts`) beside its kind and wait,
  who it is for as the headline, what approving does in a soft callout (`.approve-means`), and an
  Approve button with a check. The title has a count pill (`.page-title`); the other requests are
  rows with a picture and a quiet "Look at this one" (`.queue-row`); nothing waiting shows a calm
  check (`.empty-state`).
