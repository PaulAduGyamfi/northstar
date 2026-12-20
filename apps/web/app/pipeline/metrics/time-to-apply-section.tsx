import { cookies } from "next/headers";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { readApi } from "../../../src/system";
import {
  APPROVAL_HEADING,
  approvalRows,
  type StageRow,
  stageRows,
  TIME_TO_APPLY_HEADING,
  TimeToApplyBody,
  ttaSkippedLine,
  ttaWindowLine,
  waitingLine,
} from "../../../src/time-to-apply";
import styles from "./metrics.module.css";

function Rows({ rows }: { rows: StageRow[] }) {
  return (
    <ul className={`switch-list ${styles.rows}`}>
      {rows.map((r) => (
        <li key={r.key}>
          <span>{r.name}</span>
          <span className="muted">{r.line}</span>
        </li>
      ))}
    </ul>
  );
}

// "Time to apply" (NS-568, SRC-014): how long each step from a job's posting to its send took,
// with the wait for Paul's OK first and on its own, so he can see when he is the bottleneck. Its
// own read, so a failure here leaves the rest of the page as it was.
export async function TimeToApplySection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const read = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/time-to-apply",
    TimeToApplyBody,
  );
  if (read.kind !== "ok") {
    return (
      <section className={`card ${styles.panel}`} aria-labelledby="metrics-time-to-apply">
        <h2 id="metrics-time-to-apply">{TIME_TO_APPLY_HEADING}</h2>
        <Unreadable what="These times" unreachable={read.kind === "unreachable"} />
      </section>
    );
  }
  const body = read.body;
  const skipped = ttaSkippedLine(body);
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-time-to-apply">
      <h2 id="metrics-time-to-apply">{TIME_TO_APPLY_HEADING}</h2>
      <p className="muted">{ttaWindowLine(body)}</p>
      <div className={styles.breakdown}>
        <h3>{APPROVAL_HEADING}</h3>
        <p>{waitingLine(body)}</p>
        <Rows rows={approvalRows(body)} />
      </div>
      <div className={styles.breakdown}>
        <h3>The other steps</h3>
        <Rows rows={stageRows(body)} />
      </div>
      {skipped ? <p className="muted">{skipped}</p> : null}
    </section>
  );
}
