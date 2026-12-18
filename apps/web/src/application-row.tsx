import { rowDetail, rowPill } from "./activity-feed";
import { waitedFor } from "./approvals";
import { JobGrade } from "./job-grade";
import { PickupTime } from "./pickup-time";
import { type ApplicationView, approvalPendingSince, preparationStart } from "./pipeline";
import { Monogram, StatusPill } from "./ui";

export function ApplicationRow({
  app,
  now,
  position,
}: {
  app: ApplicationView;
  now?: number | null;
  position?: number;
}) {
  const status = rowPill(app);
  const detail = rowDetail(app);
  const age =
    now == null || preparationStart(app) !== null || approvalPendingSince(app) !== null
      ? null
      : waitedFor(app.updatedAt, now);
  return (
    <div className="application-row">
      <Monogram name={app.company ?? app.jobTitle ?? ""} />
      <div className="application-name">
        <span className="employer">
          {position ? `${position}. ` : null}
          {app.company ?? "Unknown company"}
        </span>
        <strong>{app.jobTitle ?? "Untitled job"}</strong>
      </div>
      <JobGrade score={app.fitScore} band={app.fitBand} />
      <div className="application-info">
        <StatusPill tone={status.tone}>{status.words}</StatusPill>
        <PickupTime app={app} />
        {age ? (
          <time className="application-age" dateTime={app.updatedAt}>
            Updated {age === "just now" ? age : `${age} ago`}
          </time>
        ) : null}
      </div>
      {detail && !app.pickup ? <span className="application-detail">{detail}</span> : null}
    </div>
  );
}
