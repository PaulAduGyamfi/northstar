import { type Db, readRepostCandidates, recordDuplicateSuggestion } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { nameKey, samePlace } from "./dedupe.js";

type Posting = {
  title: string | null;
  company: string | null;
  location: string | null;
  description: string | null;
  requirements: string[];
};
const words = (s: string) => new Set(nameKey(s).split(" ").filter(Boolean));
function overlap(a: string, b: string, min: number) {
  const x = words(a),
    y = words(b);
  if (Math.min(x.size, y.size) < min) return 0;
  return (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size);
}

// A suggestion requires two independent signals. Shared boilerplate alone
// is weak evidence, especially across seniority levels and specializations.
export function repostScore(a: Posting, b: Posting) {
  const company = nameKey(a.company);
  if (
    !company ||
    company !== nameKey(b.company) ||
    !nameKey(a.location) ||
    !nameKey(b.location) ||
    !samePlace(a.location, b.location)
  )
    return 0;
  // Source-specific posting IDs may change on repost. Compare only explicitly
  // labeled employer requisitions in the visible text.
  const requisition = (p: Posting) =>
    /\breq(?:uisition)?\b\.?\s*(?:id|number|no\.?)?\s*[:#-]?\s*([a-z0-9_-]*\d[a-z0-9_-]*)\b/i
      .exec((p.title ?? "") + " " + (p.description?.slice(0, 6000) ?? ""))?.[1]
      ?.toLowerCase();
  const left = requisition(a);
  const right = requisition(b);
  if (left && right && left !== right) return 0;
  const title = (t: string | null) => nameKey(t).replace(/\bdeveloper\b/g, "engineer");
  const x = title(a.title),
    y = title(b.title);
  if (!x || !y || overlap(x, y, 1) < 0.6) return 0;
  const level = (s: string) =>
    s.match(/\b(?:senior|junior|staff|principal|intern|lead|director|manager)\b/g)?.join(" ") ?? "";
  if (level(x) !== level(y)) return 0;
  const req = overlap(a.requirements.join(" "), b.requirements.join(" "), 8);
  const desc = overlap(
    a.description?.slice(0, 6000) ?? "",
    b.description?.slice(0, 6000) ?? "",
    12,
  );
  if (
    x === y
      ? !((req >= 0.55 && desc >= 0.85) || (req >= 0.9 && desc >= 0.7))
      : !(req >= 0.8 && desc >= 0.9)
  )
    return 0;
  return (req + desc) / 2;
}

export async function suggestLocalReposts(db: Db, candidateId: CandidateId) {
  const { applied, postings } = await readRepostCandidates(db, candidateId);
  const employers = new Map<string, typeof applied>();
  for (const prior of applied) {
    const key = nameKey(prior.company);
    const group = employers.get(key) ?? [];
    group.push(prior);
    employers.set(key, group);
  }
  let count = 0;
  for (const item of postings) {
    const group = employers.get(nameKey(item.company));
    // A truncated list could turn an ambiguous match into an apparent winner.
    if (!group || group.length > 20) continue;
    const matches = group
      .map((prior) => ({ prior, score: repostScore(prior, item) }))
      .filter((m) => m.score > 0);
    if (matches.length !== 1 || !matches[0]) continue;
    const { prior, score } = matches[0];
    const result = await recordDuplicateSuggestion(db, {
      candidateId,
      jobIds: [prior.id, item.id],
      similarity: score,
      source: "local",
    });
    if (result.status === "stored" && ++count >= 25) break;
  }
  return count;
}
