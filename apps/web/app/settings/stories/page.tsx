import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { SESSION_COOKIE } from "../../../src/session";
import { InterviewBody, tagWords } from "../../../src/stories";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { StoryInterview } from "./story-interview";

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
      <div className="card">
        <h1>Your stories</h1>
        <p className="muted">
          Northstar asks about one line of your resume at a time. You answer in your own words. It
          drafts a short story using only what you said, and you choose whether to keep it.
        </p>
        {view === null ? (
          <Unreadable what="Your stories" unreachable={interview.kind === "unreachable"} />
        ) : view.atom === null ? (
          <p>
            No line of your resume is waiting for a story. Each one has a story or was skipped, or
            no resume is added yet. <Link href="/settings/resume">Add your resume</Link>
          </p>
        ) : (
          // Keyed on the line and its interview, so the next line starts afresh.
          <StoryInterview key={`${view.atom.id}:${view.interviewId ?? ""}`} view={view} />
        )}
      </div>
      {view !== null && view.stories.length > 0 ? (
        <div className="card">
          <h2>Stories you kept</h2>
          <ul>
            {view.stories.map((story, i) => (
              // Titles can repeat; the order is the saved order.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above.
              <li key={i}>
                {story.title}
                {tagWords(story.competencies).length > 0 ? (
                  <span className="muted"> · {tagWords(story.competencies).join(", ")}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </AppShell>
  );
}
