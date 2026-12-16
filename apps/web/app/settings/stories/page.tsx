import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import { SESSION_COOKIE } from "../../../src/session";
import { InterviewBody, tagWords } from "../../../src/stories";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { StoryArea } from "./story-area";

// Asked for on every request: it needs Paul's session, and a saved story must show at once.
export const dynamic = "force-dynamic";

// "Your stories" on Settings (NS-324 slice 4b, CPG-003): `profile interview` and `profile stories`
// as a page. Signed out redirects to sign-in.
export default async function StoriesPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [interview, health] = await Promise.all([
    readApi(deps, "/profile/interview", InterviewBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (interview.kind === "signed_out") redirect("/sign-in");
  const view = interview.kind === "ok" ? interview.body : null;
  return (
    <AppShell current="/settings/stories" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="sparkle" />
            </span>
            <h1>Your stories</h1>
          </div>
          <p className="muted">
            Pick one line from your resume. Add a few words about your part. Northstar can use the
            facts you keep to draft answers for jobs.
          </p>
          {view === null ? (
            <Unreadable what="Your stories" unreachable={interview.kind === "unreachable"} />
          ) : null}
        </div>
        {view === null ? null : (
          <div className={`card ${styles.panel} ${styles.stories}`}>
            <StoryArea view={view} />
          </div>
        )}
        {view !== null && view.stories.length > 0 ? (
          <section className={`card ${styles.keptStories}`} aria-labelledby="kept-stories">
            <h2 id="kept-stories">Stories you kept</h2>
            <ul>
              {view.stories.map((story, i) => (
                // Titles can repeat; the order is the saved order.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                <li key={i}>
                  {story.facts ? (
                    <details>
                      <summary>{story.title}</summary>
                      <p>{story.facts}</p>
                    </details>
                  ) : (
                    story.title
                  )}
                  {tagWords(story.competencies).length > 0 ? (
                    <span className="muted"> · {tagWords(story.competencies).join(", ")}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
