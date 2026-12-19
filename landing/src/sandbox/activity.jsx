import { ActivityHeader } from "@web/app/activity-header";
import { operatingMode } from "@web/src/activity";
import { newestMatches, postedAgo, segmentCounts } from "@web/src/activity-feed";
import { JobGrade } from "@web/src/job-grade";
import { jobLocation } from "@web/src/jobs";
import { isWorking } from "@web/src/progress";
import { todayMain } from "@web/src/today";
import { ListRow, Monogram, PillLink, RowList, SectionHeader } from "@web/src/ui";
import {
  CalendarDays,
  ChevronRight,
  Hand,
  Layers,
  Send,
  Sparkles,
  Sprout,
  UserRound,
} from "lucide-react";
import { SampleScan, visibleJobs } from "./jobs";
import Link from "./navigation";
import { application } from "./pipeline";
import { act } from "./state";

const shortcuts = [
  ["/settings/profile", UserRound, "My profile"],
  ["/interviews", CalendarDays, "Interviews"],
  ["/career-dna", Sparkles, "Career DNA"],
  ["/grow", Sprout, "Grow"],
];

function FreshMatches({ matches }) {
  return (
    <section className="sample-matches" aria-labelledby="new-jobs">
      <SectionHeader id="new-jobs">Fresh matches</SectionHeader>
      {matches.length ? (
        <RowList label="Newest matches">
          {matches.slice(0, 3).map((job) => (
            <li key={job.id}>
              <Link href={`/jobs/${job.id}`} className="row-link">
                <ListRow
                  lead={<Monogram name={job.company} />}
                  title={
                    <>
                      <span className="employer">{job.company}</span>
                      {job.title}
                    </>
                  }
                  subtitle={jobLocation(job)}
                  trailing={
                    <>
                      <JobGrade score={job.score} band={job.fit.band} />
                      <span className="posting-age">
                        {postedAgo(job.ageHours)}
                        <ChevronRight size={17} aria-hidden="true" />
                      </span>
                    </>
                  }
                />
              </Link>
            </li>
          ))}
        </RowList>
      ) : (
        <p className="muted">You’ve tried every strong match in this demo.</p>
      )}
      <PillLink href="/jobs">See all your jobs</PillLink>
    </section>
  );
}

// The real header owns its animation state. Only sample application data changes the counts.
export function Activity({ data }) {
  const { items, now, automatic, paused } = data;
  const mode = operatingMode(true, false, paused, false, automatic);
  const apps = items.map(application);
  const counts = segmentCounts(apps);
  const jobs = visibleJobs(data);
  const matches = newestMatches(jobs, jobs.length);
  const waiting = items.find((item) => item.stage === "review");
  const next = todayMain(0, 0, counts.needs);
  const stats = [
    ["/jobs?fresh=true", "sky", Sparkles, "Strong matches", matches.length],
    ["/pipeline?view=list&lane=queue", "indigo", Layers, "In queue", counts.queue],
    ["/pipeline?view=list&lane=sent", "success", Send, "Sent", counts.sent],
    ["/approvals", "needs", Hand, "Needs review", counts.needs],
  ];

  return (
    <>
      <ActivityHeader mode={mode.label} working={apps.some((app) => isWorking(app.progress))} />
      <section className="kpi-grid" aria-label="At a glance">
        {stats.map(([href, accent, Icon, name, count]) => (
          <Link key={href} href={href} className="kpi-card" data-accent={accent}>
            <span className="shortcut">
              <Icon aria-hidden="true" size={21} />
            </span>
            <span className="kpi-label">{name}</span>
            <span className="kpi-value">{count}</span>
          </Link>
        ))}
        <nav className="activity-shortcuts" aria-label="Shortcuts">
          {shortcuts.map(([href, Icon, name]) => (
            <Link key={href} href={href}>
              <Icon size={16} aria-hidden="true" />
              {name}
            </Link>
          ))}
        </nav>
      </section>

      {items
        .filter((item) => item.stage === "undo")
        .map((item) => (
          <section key={item.id} className="up-next-banner">
            <p>
              Simulated send to {item.company} in {Math.ceil((item.until - now) / 1000)} seconds.
            </p>
            <button type="button" className="secondary" onClick={() => act(item.id, "undo")}>
              Undo approval
            </button>
          </section>
        ))}
      {waiting && (
        <section className="up-next-banner" aria-labelledby="up-next">
          <div className="up-next-copy">
            <p className="up-next-eyebrow">Up next</p>
            <h2 id="up-next">{next.label}</h2>
            <p className="muted">
              {waiting.title} at {waiting.company}{" "}
              <JobGrade score={waiting.score} band={waiting.fit.band} />
            </p>
          </div>
          <Link href={next.href} className="primary up-next-action">
            Start review
          </Link>
        </section>
      )}
      <SampleScan />
      <FreshMatches matches={matches} />
    </>
  );
}
