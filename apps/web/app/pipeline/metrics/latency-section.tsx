import { cookies } from "next/headers";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import {
  LATENCY_HEADING,
  LatencyBody,
  type LatencyRow,
  siteRows,
  skippedLine,
  tierRows,
  windowLine,
} from "../../../src/submission-latency";
import { readApi } from "../../../src/system";
import styles from "./metrics.module.css";

function Rows({ rows }: { rows: LatencyRow[] }) {
  return (
    <ul className={`switch-list ${styles.rows}`}>
      {rows.map((r) => (
        <li key={r.key}>
          <span>{r.name}</span>
          <span className="muted">{r.lines.join(" ")}</span>
        </li>
      ))}
    </ul>
  );
}

// "How long sending takes" (NS-547, OBV-004): per way of sending and per job site, how long
// Northstar took to send an application. Its own read, so a failure here leaves the rest of the
// page as it was.
export async function LatencySection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const read = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/latency",
    LatencyBody,
  );
  if (read.kind !== "ok") {
    return (
      <section className={`card ${styles.panel}`} aria-labelledby="metrics-latency">
        <h2 id="metrics-latency">{LATENCY_HEADING}</h2>
        <Unreadable what="These times" unreachable={read.kind === "unreachable"} />
      </section>
    );
  }
  const body = read.body;
  const sites = siteRows(body);
  const skipped = skippedLine(body);
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-latency">
      <h2 id="metrics-latency">{LATENCY_HEADING}</h2>
      <p className="muted">{windowLine(body)}</p>
      <div className={styles.breakdown}>
        <Rows rows={tierRows(body)} />
      </div>
      {sites.length > 0 ? (
        <div className={styles.breakdown}>
          <h3>By job site</h3>
          <Rows rows={sites} />
        </div>
      ) : null}
      {skipped ? <p className="muted">{skipped}</p> : null}
    </section>
  );
}
