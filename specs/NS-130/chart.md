# NS-130 slice 13: Career DNA as a living chart

Status: in progress (autonomous lane, ADR-0016; Paul asked for it through the orchestrator,
2026-12-02: "Career DNA as a living chart", card style, no share icon)
Issue: #54
Requirements: DNA-001 (the report with its evidence), DNA-004 (directions), DNA-008 (what changed)
Rules that apply: ADR-0016, ADR-0018, ADR-0038 (calm main button), AGENTS.md (`apps/api` endpoint
pattern), `.claude/rules/web.md` (plain words, readability, phone width, tokens), #574's standard
(simple for everyone), `docs/design/tokens.md`

## Why
The page says the report in sentences, but a six-part profile reads faster as a shape, and the
shape moving between versions is the reason to come back (DNA-008). Paul asked for a radar chart
with the last version behind it, in card style, and no share button.

## Behavior
- `GET /career-dna` also answers `previous`: the version before the newest, as its date and each
  dimension's key and band (null before there are two). Still no atom or story id, and no points.
- A plain-code chart in `apps/web` (`src/career-dna-chart.ts`): one spoke per dimension in report
  order (a hexagon for the six in the rubric), each point at its band's ring: not enough evidence
  at the centre, then low, medium and high on three rings. The previous version is drawn as a faint
  outline from its own bands; a dimension it didn't have sits at the centre.
- The chart card (`app/career-dna/dna-chart.tsx`, plain SVG, no library) shows the archetype from
  the stored label above it. Each point links to its row in the strengths table (`#dna-<key>`),
  where its evidence count is. The SVG has a title and a one-sentence description; the table is the
  text version for screen readers.
- "Your strengths" becomes a `stack-table` (strength, level, backed by), one row per dimension
  with the `dna-<key>` id, so it fits 320px.
- "What changed" heads its lines "Since <date of the previous version>:" (the report's own
  sentences, `changeLines`); the first report keeps its own line.
- "Roles your work points to" shows the top 4 directions.
- No share icon, no "Coming soon", no download.
- Colors only from `globals.css` tokens, in light and dark; nothing scrolls sideways at 320.

## Acceptance criteria
- [x] `GET /career-dna` answers `previous` with the version before the newest, and null for a lone
      version (tests), still with no atom or story id.
- [x] The chart's geometry is plain code with tests: points by band, the centre for not enough,
      the previous outline, a missing dimension at the centre, a count other than six.
- [x] Each point links to its table row; the table has one row per dimension (tests).
- [x] "Since <date>" heads the changes; the top 4 directions only (tests).
- [x] The page has no share or download control (test).
- [x] Plain-words, readability, phone and shell tests pass; screenshots at 1280, 390 and 320,
      light and dark.
- [x] `turbo run lint typecheck test build --force` green for `@northstar/api` and `@northstar/web`.

## Failure modes
- The report can't be read: the page shows `Unreadable` as before, and no chart.
- Directions can't be read: their card says so; the chart still shows.

## Observability
- A read: the `api.request` span as for every endpoint; no new event.

## Out of scope
- The share card (DNA-007) and Profile Grade (DNA-005). Points within a band on the chart (the
  band is the reading the page already uses). History beyond the previous version.

## Decisions made without Paul
- The chart's point links are a shortcut, not the only way in: on a phone a point is smaller than
  #574's 48px tap, and every "not enough evidence" point shares the centre. The label is part of
  each link and is the larger target, and the strengths table carries everything at full size.
- Chart labels scale with the drawing: about 24px on a wide screen, 15px at 390 and 12px at 320,
  below the 14px floor on the narrowest phones. Six names of up to 15 letters don't fit around a
  radar any larger there; the table right under the chart repeats every name at full size.
- The SVG has no `img` role (an image's children are hidden from screen readers, and the points
  are links); it keeps its title and description, and each link is named "<strength>, <level>".
