import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findBrowser, nodePorts, settingsPorts } from "./node-ports.js";

// The first run's real file ports (#794) in a temp folder: never the repo's own files.

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "northstar-first-run-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ports = () => settingsPorts(pathToFileURL(`${dir}/`), join(dir, "home"));
const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

describe("findBrowser (#794)", () => {
  const place = async (folders: string[]) => {
    const path = join(dir, "home", ".cache", "ms-playwright", ...folders, "chrome");
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, "", { mode: 0o755 });
    return path;
  };

  it("finds Playwright's newest full Chromium", async () => {
    await place(["chromium-1100", "chrome-linux64"]);
    const newest = await place(["chromium-1200", "chrome-linux64"]);
    expect(await findBrowser(join(dir, "home"))).toBe(newest);
  });

  it("never takes Playwright's headless shell", async () => {
    await place(["chromium_headless_shell-1200", "chrome-linux64"]);
    const found = await findBrowser(join(dir, "home"));
    expect(found?.includes("headless") ?? false).toBe(false);
  });

  it("skips a file this user may not run", async () => {
    const path = await place(["chromium-1300", "chrome-linux64"]);
    await chmod(path, 0o644);
    expect(await findBrowser(join(dir, "home"))).not.toBe(path);
  });
});

describe("settingsPorts (#794)", () => {
  it("makes a settings file only this user can read", async () => {
    await ports().create(".env.app", "A=1\n");
    expect([
      await readFile(join(dir, ".env.app"), "utf8"),
      await modeOf(join(dir, ".env.app")),
    ]).toEqual(["A=1\n", 0o600]);
  });

  it("never writes over a settings file that exists", async () => {
    await writeFile(join(dir, ".env"), "MINE=1\n");
    const made = await ports().create(".env", "NEW=1\n");
    expect([made, await readFile(join(dir, ".env"), "utf8")]).toEqual([false, "MINE=1\n"]);
  });

  it("replaces a file's text whole, leaving no temp file beside it", async () => {
    await writeFile(join(dir, ".env.app"), "A=change-me\n");
    await ports().replace(".env.app", "A=1\n");
    expect([
      await readFile(join(dir, ".env.app"), "utf8"),
      await modeOf(join(dir, ".env.app")),
      await readdir(dir),
    ]).toEqual(["A=1\n", 0o600, [".env.app"]]);
  });

  it("reads a missing file as none", async () => {
    expect(await ports().read(".env.example")).toBe(null);
  });

  it("makes the vault key in a private folder under home, readable by this user only", async () => {
    const path = await ports().vaultKeyFile("KEY\n");
    expect([
      path,
      await readFile(path, "utf8"),
      await modeOf(path),
      await modeOf(join(dir, "home", ".northstar")),
    ]).toEqual([join(dir, "home", ".northstar", "vault.key"), "KEY\n", 0o600, 0o700]);
  });

  it("keeps a vault key file that exists, and still names it", async () => {
    const first = await ports().vaultKeyFile("FIRST\n");
    const second = await ports().vaultKeyFile("SECOND\n");
    expect([second, await readFile(first, "utf8")]).toEqual([first, "FIRST\n"]);
  });
});

describe("local listener ownership", () => {
  it("detects an occupied port without stopping its listener, then permits restart", async () => {
    const listener = createServer();
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    const port = (listener.address() as AddressInfo).port;
    const launcher = nodePorts({}, pathToFileURL(`${dir}/`));
    try {
      expect(await launcher.portAvailable(port)).toBe(false);
      expect(listener.listening).toBe(true);
    } finally {
      await new Promise<void>((resolve) => listener.close(() => resolve()));
    }
    expect(await launcher.portAvailable(port)).toBe(true);
  });
  it("does not keep probing after this launch has stopped", async () => {
    const launcher = nodePorts({}, pathToFileURL(`${dir}/`));
    expect(
      await launcher.waitFor(
        "http://127.0.0.1:1/",
        90000,
        () => false,
        () => true,
      ),
    ).toBe(false);
  });
});
