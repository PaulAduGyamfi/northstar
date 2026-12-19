import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { protectedMain, update } = await import(
  new URL("../../../../scripts/update-on-start.mjs", import.meta.url).href
);

let cwd: string;
let release: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const head = () => git("rev-parse", "HEAD");
const write = (path: string, text: string) => writeFileSync(join(cwd, path), text);
const read = (path: string) => readFileSync(join(cwd, path), "utf8");
const install = vi.fn(async () => {});
const ports = () => ({
  cwd,
  latest: async () => release,
  fetchCommit: async () => {},
  install,
  available: async () => true,
  print: () => {},
});

// All objects already exist locally. No network, user Git settings, or real checkout.
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "northstar-update-"));
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) vi.stubEnv(key, undefined);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  install.mockClear();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Example");
  git("config", "user.email", "example@example.com");
  git("remote", "add", "origin", "https://github.com/PaulAduGyamfi/northstar.git");
  write(".gitignore", "local.txt\n");
  write("pnpm-lock.yaml", "version: 1\n");
  git("add", ".");
  git("commit", "-qm", "Installed");
  git("switch", "-qc", "release");
  write(".gitignore", "");
  write("local.txt", "upstream");
  write("pnpm-lock.yaml", "version: 2\n");
  git("add", ".");
  git("commit", "-qm", "Published");
  release = head();
  git("switch", "-q", "main");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(cwd, { recursive: true, force: true });
});

it("pins only the protected main commit with the required checks", async () => {
  const pin = (sha: string, contexts: string[]) =>
    protectedMain(async () =>
      Response.json({
        name: "main",
        protected: true,
        protection: {
          enabled: true,
          required_status_checks: { contexts, enforcement_level: "everyone" },
        },
        commit: { sha },
      }),
    );
  expect(await pin(release, ["checks"])).toBe(release);
  await expect(pin(release, [])).rejects.toThrow();
  await expect(pin("main", ["checks"])).rejects.toThrow();
});

it("fast-forwards main to the approved commit and installs only once", async () => {
  expect(await update(ports())).toBe(true);
  expect(head()).toBe(release);
  expect(git("branch", "--show-current")).toBe("main");
  expect(await update(ports())).toBe(true);
  expect(install).toHaveBeenCalledTimes(1);
});

it.each(["edited", "other branch", "fork", "diverged", "offline"])(
  "keeps the current checkout and permits launch when %s",
  async (state) => {
    if (state === "edited") write("pnpm-lock.yaml", "mine");
    if (state === "other branch") git("switch", "-qc", "work");
    if (state === "fork")
      git("remote", "set-url", "origin", "https://github.com/example/northstar.git");
    if (state === "diverged") git("commit", "--allow-empty", "-qm", "Local commit");
    const latest = async () => {
      if (state === "offline") throw new Error("offline");
      return release;
    };
    const before = [head(), git("branch", "--show-current"), read("pnpm-lock.yaml")];
    expect(await update({ ...ports(), latest })).toBe(true);
    expect([head(), git("branch", "--show-current"), read("pnpm-lock.yaml")]).toEqual(before);
    expect(install).not.toHaveBeenCalled();
  },
);

it("blocks startup and leaves an active instance alone when its port is busy", async () => {
  const before = head();
  expect(await update({ ...ports(), available: async () => false })).toBe(false);
  expect(head()).toBe(before);
  expect(install).not.toHaveBeenCalled();
});

it("preserves an ignored local file that an upstream commit would overwrite", async () => {
  write("local.txt", "mine");
  const before = head();
  expect(await update(ports())).toBe(true);
  expect(head()).toBe(before);
  expect(read("local.txt")).toBe("mine");
  expect(install).not.toHaveBeenCalled();
});

it("blocks launch on a failed install and retries it on the next start", async () => {
  install.mockRejectedValueOnce(new Error("install failed"));
  const latest = vi.fn().mockRejectedValue(new Error("offline"));
  expect(await update({ ...ports(), latest, enabled: false })).toBe(true);
  expect(await update(ports())).toBe(false);
  expect(await update({ ...ports(), latest, enabled: false })).toBe(false);
  write("pnpm-lock.yaml", "my changes");
  expect(await update({ ...ports(), latest })).toBe(false);
  expect(install).toHaveBeenCalledTimes(1);
  expect(read("pnpm-lock.yaml")).toBe("my changes");
  write("pnpm-lock.yaml", "version: 2\n");
  expect(await update({ ...ports(), latest })).toBe(true);
  expect(latest).not.toHaveBeenCalled();
  expect(head()).toBe(release);
  expect(install).toHaveBeenCalledTimes(2);
});
