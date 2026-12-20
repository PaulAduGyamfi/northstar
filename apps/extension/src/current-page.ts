import { courseTarget } from "./course-progress.js";
import { profileTabUrl } from "./profile-tab.js";
import { udemySlugFromUrl } from "./udemy.js";

const projectSites =
  /(^|\.)(claude\.ai|claude\.site|claudeusercontent\.com|chatgpt\.com|gemini\.google\.com|v0\.dev|v0\.app|bolt\.new|lovable\.dev|replit\.com)$/;
const reserved =
  /^(settings|dashboard|notifications|orgs|users|topics|collections|marketplace|sponsors|login|join|new|features|explore|search|pulls|issues|codespaces|about|pricing|enterprise|security|account|apps|organizations|teams|copilot|trending|actions)$/i;

export function currentPage(raw?: string) {
  const url = raw && URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password)
    return { kind: "none", source: "Current tab", title: "Open a job, project or course" };
  const source = url.hostname.replace(/^www\./, "");
  if (url.hostname === "github.com") {
    const [owner, repo] = url.pathname.split("/").filter(Boolean);
    if (
      url.origin === "https://github.com" &&
      owner &&
      !reserved.test(owner) &&
      /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner)
    ) {
      if (!repo) return { kind: "profile", source: "GitHub profile", title: `@${owner}`, owner };
      if (/^[a-z\d_.-]{1,100}$/i.test(repo))
        return { kind: "github", source: "GitHub · Public projects", title: `${owner}/${repo}` };
    }
    return { kind: "none", source: "GitHub", title: "Open a public project to sync" };
  }
  // Paul's own LinkedIn profile (NS-530 slice 7b): the popup offers only the profile check.
  if (profileTabUrl(raw))
    return { kind: "profile-tab", source: "LinkedIn profile", title: "Check your profile" };
  const active = courseTarget(raw);
  if (active)
    return { kind: "course", source: active.name, title: active.courseId.replaceAll("-", " ") };
  const course = udemySlugFromUrl(raw);
  if (course)
    return { kind: "udemy", source: "Udemy · Course progress", title: course.replaceAll("-", " ") };
  if (url.protocol === "https:" && projectSites.test(source))
    return { kind: "project", source: "AI project", title: source };
  return { kind: "jobs", source: "Current tab", title: source };
}
