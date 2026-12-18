import { cookies } from "next/headers";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { readApi } from "../../../src/system";
import {
  TRACKER_COLUMNS,
  TRACKER_DATES,
  TRACKER_HEADING,
  TRACKER_INTRO,
  TRACKER_OPTIONAL,
  TRACKER_REPLACES,
  TrackerView,
} from "../../../src/tracker-import";
import styles from "./metrics.module.css";
import { TrackerForm } from "./tracker-form";

// "Add your own tracker" (NS-510, DX-002): its own section and its own read, so the rest of the
// metrics page never waits on it and a failed read fails here alone.
export async function TrackerSection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const view = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/tracker",
    TrackerView,
  );
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-tracker">
      <h2 id="metrics-tracker">{TRACKER_HEADING}</h2>
      <p>{TRACKER_INTRO}</p>
      {view.kind === "ok" ? (
        <>
          <details>
            <summary>What the file needs</summary>
            <p>{TRACKER_COLUMNS}</p>
            <p>{TRACKER_OPTIONAL}</p>
            <ul>
              <li>stage_reached: {view.body.allowed.stage_reached.join(", ")}</li>
              <li>outcome: {view.body.allowed.outcome.join(", ")}</li>
              <li>channel: {view.body.allowed.channel.join(", ")}</li>
            </ul>
            <p>{TRACKER_DATES}</p>
            <p>{TRACKER_REPLACES}</p>
          </details>
          <TrackerForm initialRows={view.body.rows} />
        </>
      ) : (
        <Unreadable what="Your tracker" unreachable={view.kind === "unreachable"} />
      )}
    </section>
  );
}
