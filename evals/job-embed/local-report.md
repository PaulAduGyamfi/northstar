# Local repost comparison

Replayed the 50 synthetic pairs in pairs.jsonl with embeddings off. No recording or provider call was used.

| Positive cases | Count | Automatic text matches | Additional suggestions |
| --- | ---: | ---: | ---: |
| Requirements reordered | 6 | 6 | 0 |
| Title changed | 6 | 0 | 6 |
| Description and requirements reworded | 6 | 0 | 6 |
| Aggregator wrapper | 4 | 0 | 4 |

The strict rule missed 16 reposts. Six had different titles and the other ten did not meet its description overlap requirement. The local rule found all 16 using employer, location, role level, requirements and description. The 28 negative pairs produced zero automatic text matches and zero suggestions. The cross-source tests add examples from clinical care, accounting and education outside the original set.

These numbers describe this small fixture set used in development. They do not estimate performance on unseen jobs. The worker compares a bounded set of recent postings with existing applications. It writes a suggestion through the same ledger as the embedding path. Dismissal and confirmation use the existing Jobs buttons and preserve application history.

A separate synthetic regression from #1119 compared two otherwise identical nursing postings with distinct labeled requisition IDs. Initially the score was 0.976 and produced a false suggestion. The local detector now rejects conflicting explicit requisitions and retains the positive control with equal IDs. This does not detect unlabeled identifiers, identifiers outside the inspected text, or conflicts present only in a URL. The strict ingest rule is unchanged.
