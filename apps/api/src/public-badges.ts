import { createHash } from "node:crypto";
import { badgeRows, badgeTarget } from "@northstar/evidence";
import { type FetchDeps, safeFetch } from "@northstar/sources";

// Per API process. The short cache holds only normalized public facts and
// matching results. Bind entries to the candidate and their current contact.
export function publicBadges(deps: FetchDeps, now: () => number = Date.now) {
  const requests: number[] = [];
  const cache = new Map<string, { until: number; rows: ReturnType<typeof badgeRows> }>();
  return async (raw: string, owner: string, email: string) => {
    const target = badgeTarget(raw);
    if (!target) return [];
    const key = createHash("sha256")
      .update(JSON.stringify([owner, email, target.url]))
      .digest("hex");
    const start = now();
    for (const [k, entry] of cache) if (entry.until <= start) cache.delete(k);
    const hit = cache.get(key);
    if (hit) return structuredClone(hit.rows);
    while (requests.length && Number(requests[0]) <= start - 3600000) requests.shift();
    if (requests.length >= 40) throw Error("Too many credential reads");
    requests.push(start);
    const signal = AbortSignal.timeout(5000);
    const bounded: FetchDeps = {
      resolve: deps.resolve,
      fetch: async (url, init) => {
        if (String(url) !== target.url || signal.aborted) throw Error("Credential address refused");
        return deps.fetch(url, {
          ...init,
          credentials: "omit",
          redirect: "manual",
          headers: { accept: "application/json, application/ld+json" },
          signal,
        });
      },
    };
    try {
      const result = await Promise.race([
        safeFetch(bounded, target.url, { maxBytes: 524288, followRedirects: false }),
        new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("Timed out")), { once: true }),
        ),
      ]);
      if (result.status !== 200 || !/^application\/(?:ld\+)?json(?:;|$)/i.test(result.contentType))
        return [];
      const rows = badgeRows(target, JSON.parse(result.body), email);
      cache.set(key, { rows: structuredClone(rows), until: start + 300000 });
      return rows;
    } catch {
      throw Error("Credential unavailable");
    }
  };
}
