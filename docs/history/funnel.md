# History: packages/funnel

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `packages/funnel/` (NS-113): the 9-month backfill, funnel records derived by plain code from
  `funnel_message` and `funnel_manual_row` (`packages/db`, `funnel-schema.ts`), the tracker CSV
  import, the funnel report (Wilson intervals, rejection latency) and the hypothesis board.
  `funnel-baselines.json` holds the assumed conversion rates; every one is labelled an assumption.
