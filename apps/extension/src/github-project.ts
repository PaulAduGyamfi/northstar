import type { Settings } from "./settings.js";
// No page scraping: send only the public project URL and a previously selected name, if any.
export function githubProjectRequest(
  settings: Settings,
  rawUrl: string | undefined,
  rawUsername?: string,
): { url: string; init: RequestInit } | null {
  try {
    const url = new URL(rawUrl ?? "");
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, "");
    const username = rawUsername?.trim();
    const milestone = /^\/[^/]+\/[^/]+\/(commit\/[a-f0-9]{40}|pull\/[1-9]\d{0,11})\/?$/i
      .exec(url.pathname)?.[1]
      ?.toLowerCase();
    const login = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.port ||
      url.username ||
      url.password ||
      !owner ||
      !login.test(owner) ||
      !repo ||
      !/^[a-z\d_.-]{1,100}$/i.test(repo) ||
      repo === "." ||
      repo === ".." ||
      (username !== undefined && !login.test(username))
    )
      return null;
    return {
      url: `${settings.apiOrigin}/growth/github-sync`,
      init: {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${settings.token}` },
        body: JSON.stringify({
          repositoryUrl: `https://github.com/${owner.toLowerCase()}/${repo.toLowerCase()}${milestone ? `/${milestone}` : ""}`,
          username,
        }),
        signal: AbortSignal.timeout(35_000),
      },
    };
  } catch {
    return null;
  }
}
export function githubProjectResult(status: number, body: unknown): string {
  const message = syncResult(status, body);
  return status === 200 &&
    message.startsWith("Saved") &&
    body &&
    typeof body === "object" &&
    "careerDnaLater" in body &&
    body.careerDnaLater === true
    ? `${message} Your Career DNA report has not updated yet. Sync again to retry.`
    : message;
}

const UPDATE_NORTHSTAR =
  "Start the latest version of Northstar. If you already did, check the Northstar address in Options.";

function syncResult(status: number, body: unknown): string {
  if (status === 401 || status === 403)
    return "Your extension key was not accepted. Check Options.";
  if (status === 404) return "This project is not public or could not be found.";
  if (status === 400) return "Open a public project and check that Northstar is up to date.";
  if (status === 503) {
    const code = body && typeof body === "object" && "error" in body ? body.error : null;
    switch (code) {
      case "project_schema":
        return `Northstar is missing a database update. ${UPDATE_NORTHSTAR}`;
      case "project_column":
        return `Northstar’s database is missing a project field. ${UPDATE_NORTHSTAR}`;
      case "project_function":
        return `Northstar’s database can’t run a step needed for project sync. ${UPDATE_NORTHSTAR}`;
      case "project_access":
        return "Northstar was denied access to project data. Check the database permissions on the computer running Northstar, then sync again.";
      case "project_disk":
        return "The database is out of space. Free up disk space on the computer running Northstar, then sync again.";
      case "project_busy":
        return "Another update is using the project. Wait a few seconds and sync again.";
      case "project_constraint":
        return "The database rejected the project details. Check the existing project in Grow before syncing again.";
      case "project_history":
        return "Northstar couldn’t open your saved projects. Check Status for database problems, then sync again.";
      case "project_save":
        return "GitHub replied, but Northstar couldn’t confirm the save. Check Career DNA for the project before syncing again.";
      case "github_network":
        return "Northstar couldn’t reach GitHub. Check the connection on the computer running Northstar and sync again.";
      case "github_busy":
        return "GitHub is having trouble. Try syncing again in a few minutes.";
      case "github_response":
        return "GitHub sent project data Northstar couldn’t read. Check the public project page and try again.";
      case "github_read":
        return "Northstar couldn’t read the public GitHub project. Check the project link and try again.";
      default:
        return "Sync failed. Restart Northstar with the latest update to see which step failed.";
    }
  }
  if (status === 409)
    return "You removed this project in Northstar. Add it again in Grow before syncing.";
  if (status === 429) return "GitHub's read limit was reached. Try again in an hour.";
  if (status === 0)
    return "Could not confirm the save. It may have saved; check Career DNA before trying again.";
  if (
    status !== 200 ||
    !body ||
    typeof body !== "object" ||
    !("synced" in body) ||
    body.synced !== true
  )
    return "Could not confirm the sync. Try again.";
  const result = body as {
    statsOnly?: boolean;
    attribution?: unknown;
    commits?: unknown;
    languages?: unknown;
    tools?: unknown;
    repositorySkillCount?: unknown;
    projectId?: unknown;
    cached?: unknown;
    careerDnaLater?: unknown;
  };
  if (
    typeof result.projectId !== "string" ||
    !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(result.projectId) ||
    typeof result.cached !== "boolean" ||
    typeof result.careerDnaLater !== "boolean" ||
    typeof result.commits !== "number" ||
    !Number.isInteger(result.commits) ||
    result.commits < 0 ||
    result.commits > 2 ||
    (result.repositorySkillCount !== undefined &&
      (typeof result.repositorySkillCount !== "number" ||
        !Number.isInteger(result.repositorySkillCount) ||
        result.repositorySkillCount < 0 ||
        result.repositorySkillCount > 80)) ||
    (result.tools !== undefined &&
      (!Array.isArray(result.tools) ||
        result.tools.length > 20 ||
        !result.tools.every((t) => typeof t === "string" && t.length > 0 && t.length <= 80))) ||
    !Array.isArray(result.languages) ||
    result.languages.length > 20 ||
    !result.languages.every((l) => typeof l === "string" && l.length > 0 && l.length <= 80)
  )
    return "Could not confirm the sync. Try again.";
  if (result.attribution === "fork")
    return "Saved public project stats. Forks do not add skill evidence.";
  if (
    result.repositorySkillCount &&
    (result.attribution === "matched" ||
      result.attribution === "none" ||
      result.attribution === "unavailable")
  ) {
    const found = `Found ${result.repositorySkillCount} project ${result.repositorySkillCount === 1 ? "skill" : "skills"}. See the sources in Career DNA.`;
    if (result.statsOnly === true)
      return `${found} To link your work, choose your GitHub profile in the extension.`;
    if (result.attribution === "unavailable")
      return `${found} Your code changes couldn't be checked. Try again later.`;
    if (result.attribution === "none") return `${found} No recent changes were linked to you.`;
    return found;
  }
  if (result.statsOnly === true && result.attribution === "none")
    return "Saved public stats. To link your work, open your own GitHub profile and choose it in the extension.";
  if (result.attribution === "unavailable")
    return "Saved public project stats. Your code changes could not be checked. Try again later.";
  if (result.attribution === "none")
    return "Saved public project stats. No recent code changes were linked to your GitHub name.";
  if (
    result.attribution !== "matched" ||
    !Number.isInteger(result.commits) ||
    !Array.isArray(result.languages)
  )
    return "Could not confirm the sync. Try again.";
  return result.languages.length > 0 || (Array.isArray(result.tools) && result.tools.length > 0)
    ? "Saved code-change evidence. Open Career DNA to see the sources and project stats."
    : "Saved public project stats. The checked changes gave no language evidence.";
}
