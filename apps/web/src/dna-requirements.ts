import type { JobView } from "./jobs";

// Only comparable pairs from the same job. A job with no listed requirements has no bar.
export function jobBars(jobs: readonly JobView[]) {
  return jobs.flatMap(({ id, rank, title, company, fit, why }) => {
    const counts = why?.mustHave;
    if (!counts) return [];
    const { matched, total } = counts;
    if (
      !Number.isSafeInteger(matched) ||
      !Number.isSafeInteger(total) ||
      matched < 0 ||
      total < 1 ||
      matched > total
    )
      return [];
    return [
      {
        id,
        rank,
        title,
        company,
        ...(fit ? { fit: { score: fit.score, band: fit.band } } : {}),
        matched,
        missing: total - matched,
      },
    ];
  });
}

export type JobBar = ReturnType<typeof jobBars>[number];
