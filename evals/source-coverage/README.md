# Compare job sources offline

Run `pnpm --filter evals eval source-coverage` from the repo root to reproduce
the [synthetic example](sample.json). It adds two relevant openings, one under an
hour old. Combined coverage rises from 2/5 to 4/5. These numbers describe a fixture.

For a permitted evaluation, copy the format to the ignored file
`evals/source-coverage/private/snapshot.json` and run
`pnpm --filter evals eval source-coverage --private`. A missing or invalid file fails
the comparison. The command prints aggregates and contacts no providers.

1. Hold roles, geography, polling interval and cutoff (`asOf`) constant. Use the same
   relevance rubric across sources and include a mix of professions.
2. Review an independent sample of openings, including ones both sources missed.
   Give each distinct opening one anonymous key, the original posting time with a
   time zone (or null), and a human relevance label. Resolve ambiguous duplicates
   before comparing. Omit names, raw posting IDs, URLs, descriptions and personal data.
3. Put one key per observed row in `current` or `candidate`, including repeats.

Duplicate rate uses extra rows divided by rows. Relevance uses unique openings.
Coverage uses the relevant reference set. The additional count excludes overlaps.
Age counts include only relevant openings. Under one hour is part of under 24 hours.
Missing and future dates count as unknown. Empty denominators display as n/a.

Compare additional fresh matches across multiple windows before spending money.
If the reference contains only the two sources' union, combined coverage is always
100% when any match exists. It cannot estimate market coverage. Check [provider terms](../../docs/job-data-apis-terms.md)
before collecting samples or publishing any figures.
