import Link from "next/link";
import { NETWORK_HREF, SEE_ALL, WARM_HEADING, type WarmPaths, warmLines } from "../src/network";
import { PeopleRows } from "./network-people";

// "Ask for a warm referral first" (NS-531, OUT-003) on a job's page and an application's page:
// the people Paul knows at the job's company, read by the page apart from its other reads, so it
// fails alone. Nothing shows when nobody matches or the list couldn't be read (`view` null): it
// is a suggestion, never a claim that nobody is there.
export function WarmPathsCard({
  view,
  company,
}: {
  view: WarmPaths | null;
  company: string | null;
}) {
  if (view === null || view.total === 0) return null;
  return (
    <section className="detail-section" aria-labelledby="warm-referral">
      <h2 id="warm-referral">{WARM_HEADING}</h2>
      {warmLines(view, company).map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
      <PeopleRows people={view.people} label={WARM_HEADING} />
      <Link href={NETWORK_HREF} className="link-arrow">
        {SEE_ALL}
      </Link>
    </section>
  );
}
