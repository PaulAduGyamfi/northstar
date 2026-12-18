import { cookies } from "next/headers";
import Link from "next/link";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  channelRows,
  DIAGNOSTICS_EMPTY,
  DiagnosticsBody,
  diagnosisLine,
  ideaRows,
  knockoutLine,
  LATENCY_ROWS,
  STEPS_NOTE,
  stageRows,
  stepFlag,
  stepLine,
  stepName,
  tooNewLine,
} from "../../../src/search-diagnostics";
import { SESSION_COOKIE } from "../../../src/session";
import { readApi } from "../../../src/system";
import styles from "./metrics.module.css";

// "Where your search loses people" (NS-509, DX-003/004/005/013): the full funnel from your email
// history and tracker, how fast the noes came, the ideas about what's holding the search back and
// how you applied. Its own read, so a failure here leaves the rest of the page as it was.
export async function DiagnosticsSection() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const read = await readApi(
    { apiOrigin: webConfig().apiOrigin, token, fetch },
    "/pipeline/diagnostics",
    DiagnosticsBody,
  );
  if (read.kind !== "ok") {
    return (
      <section className={`card ${styles.panel}`} aria-labelledby="metrics-search">
        <h2 id="metrics-search">Where your search loses people</h2>
        <Unreadable what="This check" unreachable={read.kind === "unreachable"} />
      </section>
    );
  }
  const d = read.body;
  if (d.total === 0) {
    return (
      <section className={`card ${styles.panel}`} aria-labelledby="metrics-search">
        <h2 id="metrics-search">Where your search loses people</h2>
        <p>{DIAGNOSTICS_EMPTY}</p>
      </section>
    );
  }
  const recent = tooNewLine(d);
  const knockout = knockoutLine(d);
  const diagnosis = diagnosisLine(d);
  return (
    <section className={`card ${styles.panel}`} aria-labelledby="metrics-search">
      <h2 id="metrics-search">Where your search loses people</h2>
      {diagnosis ? (
        <p>
          <strong>{diagnosis}</strong>
        </p>
      ) : null}
      <div className={styles.breakdown}>
        <h3>Each step</h3>
        <ul className={`switch-list ${styles.rows}`}>
          {stageRows(d).map((r) => (
            <li key={r.name}>
              <span>{r.name}</span>
              <strong>{r.count}</strong>
            </li>
          ))}
        </ul>
        <ul className={`switch-list ${styles.rows}`}>
          {d.steps.flatMap((s) => {
            const name = stepName(s.key);
            if (name === null) return [];
            const flag = stepFlag(s);
            return [
              <li key={s.key}>
                <span>{name}</span>
                <span className="muted">
                  {stepLine(s, d.minSample)}
                  {flag ? ` ${flag}.` : ""}
                </span>
              </li>,
            ];
          })}
        </ul>
        <p className="muted">{STEPS_NOTE}</p>
        {recent ? <p className="muted">{recent}</p> : null}
      </div>
      <div className={styles.breakdown}>
        <h3>How fast the noes came</h3>
        <ul className={`switch-list ${styles.rows}`}>
          {LATENCY_ROWS.map((r) => (
            <li key={r.key}>
              <span>{r.name}</span>
              <strong>{d.latency[r.key]}</strong>
            </li>
          ))}
        </ul>
        {knockout ? <p>{knockout}</p> : null}
      </div>
      <div className={styles.breakdown}>
        <h3>What might be holding you back</h3>
        <ul className={`switch-list ${styles.rows}`}>
          {ideaRows(d).map((r) => (
            <li key={r.id}>
              <span>
                <strong>{r.title}</strong> <span className="status-label">{r.status}</span>
              </span>
              <span className="muted">
                {r.evidence}
                {r.next ? ` Next: ${r.next}` : ""}
                {r.link ? (
                  <>
                    {" "}
                    <Link href={r.link.href}>{r.link.label}</Link>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.breakdown}>
        <h3>How you applied</h3>
        <ul className={`switch-list ${styles.rows}`}>
          {channelRows(d).map((r) => (
            <li key={r.channel}>
              <span>{r.name}</span>
              <span>{r.line}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
