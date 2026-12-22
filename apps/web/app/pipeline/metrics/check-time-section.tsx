import { cookies } from "next/headers";
import { Unreadable } from "../../../src/cant-reach";
import {
  CHECK_TIME_HEADING,
  CheckTimeBody,
  checkRows,
  checkWindowLine,
} from "../../../src/check-time";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { readApi } from "../../../src/system";
import styles from "./metrics.module.css";

// "Checks you passed yourself" (NS-602 slice 2): how long a check only Paul could pass took, from
// the stop to its card closing. Its own read, so a failure here leaves the rest of the page as it
// was.
export async function CheckTimeSection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const read = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/check-time",
    CheckTimeBody,
  );
  if (read.kind !== "ok") {
    return (
      <section className={`card ${styles.panel}`} aria-labelledby="metrics-check-time">
        <h2 id="metrics-check-time">{CHECK_TIME_HEADING}</h2>
        <Unreadable what="These times" unreachable={read.kind === "unreachable"} />
      </section>
    );
  }
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-check-time">
      <h2 id="metrics-check-time">{CHECK_TIME_HEADING}</h2>
      <p className="muted">{checkWindowLine(read.body)}</p>
      <ul className={`switch-list ${styles.rows}`}>
        {checkRows(read.body).map((r) => (
          <li key={r.key}>
            <span>{r.name}</span>
            <span className="muted">{r.line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
