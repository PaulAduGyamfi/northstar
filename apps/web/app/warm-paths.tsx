import { cookies } from "next/headers";
import Link from "next/link";
import { webConfig } from "../src/config";
import { NETWORK_HREF, SEE_ALL, WARM_HEADING, WarmPaths, warmLines } from "../src/network";
import { SESSION_COOKIE } from "../src/session";
import { readApi } from "../src/system";
import { PeopleRows } from "./network-people";

// "Ask for a warm referral first" (NS-531, OUT-003) on a job's page and an application's page:
// the people Paul knows at the job's company, read apart so it fails alone. Nothing shows when
// nobody matches or the list can't be read: it is a suggestion, never a claim that nobody is
// there.
export async function WarmPathsCard({ jobId, company }: { jobId: string; company: string | null }) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const read = await readApi(deps, `/network/job?id=${encodeURIComponent(jobId)}`, WarmPaths);
  if (read.kind !== "ok" || read.body.total === 0) return null;
  return (
    <section className="detail-section" aria-labelledby="warm-referral">
      <h2 id="warm-referral">{WARM_HEADING}</h2>
      {warmLines(read.body, company).map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
      <PeopleRows people={read.body.people} label={WARM_HEADING} />
      <Link href={NETWORK_HREF} className="link-arrow">
        {SEE_ALL}
      </Link>
    </section>
  );
}
