# Estimated cost per submission

Open **Status → AI help costs**. [Spending limits and metering](../cost-model.md)
apply independently of this estimate.

Status uses the current UTC month. It divides total metered AI spend by the number of
applications that first reached submitted during that month. This includes manual
submissions and jobs that have since moved to interview or another stage. A queued job
does not count. The numerator includes work on jobs that never made it to submission.

The headline compares this average with the $0.05 goal. The second figure shows ongoing
model costs after removing setup (resume reading, story drafts and positioning) and
duplicate checks (embeddings). Both figures use the same submission count. For example,
$1 in total costs over 20 submissions gives $0.050 per submission. If setup cost $0.20
and duplicate checks cost $0.10, the ongoing average is $0.035.

[ADR-0076 §8](../adr/0076-model-tiers-per-route.md) calls for at least 20 submissions.
With fewer than 20, the panel shows progress. If history hits the reader's 5,000-record
limit, a required read fails or route totals disagree with the monthly total, the
estimate is unavailable. The next Status load checks again. The database meters calls
by route, so this monthly figure cannot tell you the charge for a particular application.
