import { cookies } from "next/headers";
import {
  BACKFILL_FIRST,
  BACKFILL_HEADING,
  BACKFILL_INTRO,
  BACKFILL_KEEPS,
  BackfillView,
} from "../../../src/backfill";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { readApi } from "../../../src/system";
import { BackfillForm } from "./backfill-form";
import styles from "./metrics.module.css";

// "Read your past job emails" (NS-510, DX-001): its own section and its own read, so the rest of
// the metrics page never waits on it and a failed read fails here alone.
export async function BackfillSection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const view = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/backfill",
    BackfillView,
  );
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-backfill">
      <h2 id="metrics-backfill">{BACKFILL_HEADING}</h2>
      <p>{BACKFILL_INTRO}</p>
      <p className="muted">{BACKFILL_KEEPS}</p>
      <p className="muted">{BACKFILL_FIRST}</p>
      {view.kind === "ok" ? (
        <BackfillForm initial={view.body} />
      ) : (
        <Unreadable what="This part" unreachable={view.kind === "unreachable"} />
      )}
    </section>
  );
}
