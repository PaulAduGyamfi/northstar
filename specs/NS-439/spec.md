# NS-439: Recover saved decisions after long downtime

Parent #1051, issue #1063. Requirements APPLY-004, RES-006, RES-009.

Keep the seven-day history window for ordinary relay work. Include an older settled outcome only
when it is the newest package for an application still awaiting approval and no submission was
ever claimed for that application. Current Gate decisions, undo and withdrawal remain authoritative.
No new approval or submission permission is inferred. Existing cyclic cursor bounds each pass.

Tests: old active package recovered after a late workflow start; completed/attempted/superseded
packages excluded; undone decisions absent and withdrawals win. Real reader plus synthetic relay.
