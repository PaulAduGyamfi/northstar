// Runs before Northstar has built anything. Only Node built-ins are available.
// No settings, tokens, release scripts or Git output go to the terminal.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const project = "PaulAduGyamfi/northstar";
const host = "github.com";
const repository = `https://${host}/${project}.git`;
const origins = [
  repository,
  repository.slice(0, -4),
  `git@${host}:${project}.git`,
  `ssh://git@${host}/${project}.git`,
];
const revision = /^[0-9a-f]{40}$/;

// GitHub enforces the required PR check on main. The separate post-merge
// workflow can be cancelled by the next merge, even for a successful release.
export async function protectedMain(request = fetch) {
  const response = await request(`https://api.${host}/repos/${project}/branches/main`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Northstar-updates" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("unavailable");
  const branch = await response.json();
  const checks = branch.protection?.required_status_checks?.contexts;
  if (
    branch.name !== "main" ||
    branch.protected !== true ||
    branch.protection?.enabled !== true ||
    branch.protection.required_status_checks?.enforcement_level !== "everyone" ||
    !Array.isArray(checks) ||
    !checks.includes("checks") ||
    typeof branch.commit?.sha !== "string" ||
    !revision.test(branch.commit.sha)
  ) {
    throw Error("unverified");
  }
  return branch.commit.sha;
}

function portAvailable() {
  return new Promise((resolve) => {
    const socket = createServer();
    socket.once("error", () => resolve(false));
    socket.listen(3100, "127.0.0.1", () => socket.close(() => resolve(true)));
  });
}

function installLocked(cwd) {
  execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
    cwd,
    stdio: "ignore",
  });
}

export async function update({
  cwd = process.cwd(),
  enabled = true,
  available = portAvailable,
  latest = protectedMain,
  fetchCommit,
  install = installLocked,
  print = console.log,
} = {}) {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      timeout: 20000,
    }).trim();
  const busy = () => {
    print("Northstar is already open or port 3100 is in use. No update was started.");
    return false;
  };
  if (!(await available())) return busy();
  let dir;
  try {
    dir = git("rev-parse", "--absolute-git-dir");
  } catch {
    return true; // A source archive or a machine without Git.
  }
  const pending = join(dir, "northstar-install-pending");
  if (!enabled) {
    if (!existsSync(pending)) return true;
    print("Northstar has an unfinished update. Run pnpm start with automatic updates on to retry.");
    return false;
  }
  const head = () => git("rev-parse", "--verify", "HEAD");
  const eligible = () =>
    git("rev-parse", "--show-toplevel") === cwd &&
    git("symbolic-ref", "--short", "HEAD") === "main" &&
    origins.includes(git("remote", "get-url", "origin")) &&
    ![
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-apply",
      "rebase-merge",
      "sequencer",
      "index.lock",
    ].some((name) => existsSync(join(dir, name))) &&
    !git("status", "--porcelain", "--untracked-files=normal");
  async function finish(target) {
    try {
      await install(cwd);
      unlinkSync(pending);
      print(`Northstar updated to ${target.slice(0, 7)}.`);
      return true;
    } catch {
      print("Northstar could not finish installing the update. Run pnpm start to retry.");
      return false;
    }
  }
  let advancingFrom;
  try {
    const before = head();
    const interrupted = existsSync(pending) && readFileSync(pending, "utf8") === before;
    if (!eligible()) {
      if (interrupted) throw Error("unfinished install");
      print(
        "Automatic updates need a clean main checkout of the official project. Starting your local copy.",
      );
      return true;
    }
    // Write the marker *before* merging. If startup is interrupted after the
    // fast-forward, finish the install even when GitHub is offline next time.
    if (interrupted) return finish(before);
    if (existsSync(pending)) unlinkSync(pending);
    const target = await latest();
    if (typeof target !== "string" || !revision.test(target)) throw Error("unverified");
    if (before === target) return true;
    if (fetchCommit) await fetchCommit(target);
    else {
      git(
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--no-recurse-submodules",
        repository,
        "refs/heads/main:refs/remotes/origin/main",
      );
      git("merge-base", "--is-ancestor", target, "refs/remotes/origin/main");
    }
    git("merge-base", "--is-ancestor", before, target);
    if (!(await available())) return busy();
    if (!eligible() || head() !== before) throw Error("changed checkout");
    writeFileSync(pending, target, { flag: "wx", mode: 0o600 });
    advancingFrom = before;
    print("Updating Northstar from GitHub…");
    git("merge", "--ff-only", "--no-overwrite-ignore", "--quiet", target);
    if (head() !== target) throw Error("unexpected checkout");
    return finish(target);
  } catch {
    if (advancingFrom) {
      try {
        if (head() === advancingFrom && eligible()) unlinkSync(pending);
      } catch {
        // If the checkout can't be verified, keep the recovery marker.
      }
    }
    if (existsSync(pending)) {
      print("Northstar has an unfinished update. Check git status on main, then retry pnpm start.");
      return false;
    }
    print("Northstar could not apply a verified update. Starting the local version.");
    return true;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!(await update({ enabled: process.argv[2] !== "off" }))) process.exitCode = 1;
}
