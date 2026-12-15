import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { GoogleBody } from "../../src/google-connect";
import { Icon } from "../../src/icons";
import { INTERVIEWS_INTRO, InterviewsBody, NO_INTERVIEWS } from "../../src/interviews";
import { LoopsBody } from "../../src/loops";
import { SectionNav } from "../../src/section-nav";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { WaitingWrites } from "../../src/waiting-writes";
import { GoogleAccess } from "../inbox/google-access";
import styles from "../inbox/inbox.module.css";
import { Interviews } from "./interview-list";

// Asked for on every request: a new detection or decision shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

// Interviews found on Paul's calendar (NS-240 slice 5, CAL-002). An invite isn't authenticated,
// so each one is "not verified" until he confirms or dismisses it, and neither choice moves an
// application's status. Signed out redirects to sign-in.
export default async function InterviewsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [interviews, health, google, googleWrites, loops] = await Promise.all([
    readApi(deps, "/interviews", InterviewsBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/settings/google", GoogleBody),
    readApi(deps, "/settings/google/writes", GoogleBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  if (interviews.kind === "signed_out") redirect("/sign-in");
  const items = interviews.kind === "ok" ? interviews.body.items : [];
  return (
    <AppShell current="/interviews" health={dotStatus(health)}>
      <SectionNav current="/interviews" />
      <div className={styles.inbox}>
        <div className={`card ${styles.intro}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="calendar" />
            </span>
            <h1>Interviews</h1>
          </div>
          {interviews.kind !== "ok" ? (
            <Unreadable what="Your interviews" unreachable={interviews.kind === "unreachable"} />
          ) : interviews.body.items.length === 0 ? (
            <p>{NO_INTERVIEWS}</p>
          ) : (
            <p className="muted">{INTERVIEWS_INTRO}</p>
          )}
        </div>
        <WaitingWrites context="calendar" health={health} writes={googleWrites} loops={loops} />
        <GoogleAccess
          state={google.kind === "ok" ? google.body : null}
          writes={googleWrites.kind === "ok" ? googleWrites.body : null}
          health={health.kind === "ok" ? health.body : null}
          context="calendar"
        />
        {items.length === 0 ? null : <Interviews items={items} />}
      </div>
    </AppShell>
  );
}
