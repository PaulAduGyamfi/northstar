import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadVapidConfig, loadVaultKey } from "@northstar/gateways";
import { describe, expect, it } from "vitest";
import { memorySettings } from "../test/settings-files.js";
import {
  activeValue,
  appLoginCommand,
  FIRST_RUN_WORDS,
  fillLine,
  fillUrlPassword,
  prepareSettings,
  scramVerifier,
  splitExample,
  VAPID_SUBJECT,
  vapidPair,
} from "./first-run.js";

// `pnpm start`'s first run (#794) on files in memory: the committed example's own text, fixed
// random bytes, no disk and no terminal.

const EXAMPLE = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
const KEY = `sk-ant-test-${"a".repeat(40)}`;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
// The settings as a record, the way an app reads them.
const asEnv = (text: string) =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((l) => /^[A-Z_0-9]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );

async function firstRun(answer: string | null = KEY) {
  const s = memorySettings({ ".env.example": EXAMPLE }, { answer });
  const result = await prepareSettings(s.ports);
  return { ...s, result, owner: s.store[".env"] ?? "", apps: s.store[".env.app"] ?? "" };
}

describe("splitExample (#794)", () => {
  it("splits the committed example at its Apps line", () => {
    const parts = splitExample(EXAMPLE);
    expect([
      parts?.owner.includes("POSTGRES_PASSWORD="),
      parts?.owner.includes("DATABASE_URL="),
      parts?.apps.includes("DATABASE_URL="),
      parts?.apps.includes("POSTGRES_PASSWORD="),
    ]).toEqual([true, false, true, false]);
  });

  it("finds nothing to split in a file without the Apps line", () => {
    expect(splitExample("POSTGRES_PASSWORD=change-me\n")).toBe(null);
  });
});

describe("prepareSettings on a first run (#794)", () => {
  it("gives the owner one new database password, the same in the migration link", async () => {
    const { owner } = await firstRun();
    const password = activeValue(owner, "POSTGRES_PASSWORD");
    expect([
      /^[0-9a-f]{48}$/.test(password ?? ""),
      activeValue(owner, "DATABASE_MIGRATION_URL"),
    ]).toEqual([true, `postgres://northstar:${password}@127.0.0.1:5432/northstar`]);
  });

  it("leaves no placeholder in the owner's file, which names no storage key (NS-473)", async () => {
    const { owner } = await firstRun();
    // The example's comments may name the placeholder; only its setting lines must be filled.
    const settings = owner.split("\n").filter((line) => !line.trimStart().startsWith("#"));
    expect([settings.some((l) => l.includes("change-me")), owner.includes("S3_")]).toEqual([
      false,
      false,
    ]);
  });

  it("puts the owner's credentials in the owner's file only", async () => {
    const { apps } = await firstRun();
    expect([apps.includes("POSTGRES_PASSWORD"), apps.includes("DATABASE_MIGRATION_URL")]).toEqual([
      false,
      false,
    ]);
  });

  it("gives the app's database login a password of its own", async () => {
    const { owner, apps } = await firstRun();
    const url = activeValue(apps, "DATABASE_URL") ?? "";
    const password = /:([^:@]+)@/.exec(url.slice("postgres://".length))?.[1];
    expect([
      url.startsWith("postgres://northstar_app:"),
      /^[0-9a-f]{48}$/.test(password ?? ""),
      password === activeValue(owner, "POSTGRES_PASSWORD"),
    ]).toEqual([true, true, false]);
  });

  it("prints the sign-in key once and keeps only its SHA-256", async () => {
    const { apps, printed } = await firstRun();
    const shown = printed.find((p) => p.startsWith("Your sign-in key"));
    const key = /\n {2}(\S+)\n/.exec(shown ?? "")?.[1] ?? "";
    expect([
      /^[A-Za-z0-9_-]{43}$/.test(key),
      activeValue(apps, "NORTHSTAR_SIGNIN_KEY_SHA256"),
      apps.includes(key),
      printed.join("\n").split(key).length - 1,
    ]).toEqual([true, sha256(key), false, 1]);
  });

  it("says a sign-in key and the app's database password were made", async () => {
    const { result, apps } = await firstRun();
    const password = /northstar_app:([0-9a-f]+)@/.exec(apps)?.[1] ?? "";
    expect(result).toEqual({ signinKeyMade: true, appPasswordSha256: sha256(password) });
  });

  it("makes a vault key the gateway can read, and names its file", async () => {
    const { apps, vaultKeys } = await firstRun();
    const key = await loadVaultKey(
      { VAULT_MASTER_KEY_FILE: activeValue(apps, "VAULT_MASTER_KEY_FILE") ?? undefined },
      async () => vaultKeys[0] ?? "",
    );
    expect([vaultKeys.length, typeof key]).toEqual([1, "object"]);
  });

  it("turns on push with a key pair the worker accepts", async () => {
    const { apps } = await firstRun();
    const config = loadVapidConfig(asEnv(apps));
    expect([config?.subject, activeValue(apps, "PUSH_VAPID_SUBJECT")]).toEqual([
      VAPID_SUBJECT,
      VAPID_SUBJECT,
    ]);
  });

  it("saves the Claude key Paul pastes", async () => {
    const { apps, printed } = await firstRun(KEY);
    expect([
      activeValue(apps, "ANTHROPIC_API_KEY"),
      printed.includes(FIRST_RUN_WORDS.claudeSaved),
    ]).toEqual([KEY, true]);
  });

  it("never prints the Claude key", async () => {
    const { printed } = await firstRun(KEY);
    expect(printed.join("\n").includes(KEY)).toBe(false);
  });

  it("leaves the Claude key out and says the AI steps are off when Paul skips it", async () => {
    const { apps, printed } = await firstRun("");
    expect([
      activeValue(apps, "ANTHROPIC_API_KEY"),
      printed.includes(FIRST_RUN_WORDS.claudeSkipped),
    ]).toEqual(["change-me", true]);
  });

  it("skips the Claude key when there is no terminal to ask in", async () => {
    const { apps } = await firstRun(null);
    expect(activeValue(apps, "ANTHROPIC_API_KEY")).toBe("change-me");
  });

  it("saves nothing that could add a setting when the pasted key isn't one", async () => {
    const { apps, printed } = await firstRun(`${KEY}\nAPPLY_DAILY_CAP=25`);
    expect([
      activeValue(apps, "ANTHROPIC_API_KEY"),
      activeValue(apps, "APPLY_DAILY_CAP"),
      printed.includes(FIRST_RUN_WORDS.claudeBad),
    ]).toEqual(["change-me", null, true]);
  });

  it("leaves the Google clients and the extension key for Paul", async () => {
    const { apps } = await firstRun();
    expect(
      [
        "GOOGLE_OAUTH_CLIENT_ID",
        "GOOGLE_READS_OAUTH_CLIENT_ID",
        "GOOGLE_WRITES_OAUTH_CLIENT_ID",
        "NORTHSTAR_EXTENSION_TOKEN_SHA256",
        "OPENAI_API_KEY",
      ].map((n) => activeValue(apps, n)),
    ).toEqual(["change-me", "change-me", "change-me", "change-me", "change-me"]);
  });
});

describe("prepareSettings and the sending browser (#794)", () => {
  const run = async (browser: string | null, apps?: string) => {
    const files = {
      ".env.example": EXAMPLE,
      ...(apps === undefined ? {} : { ".env": "", ".env.app": apps }),
    };
    const s = memorySettings(files, { browser });
    await prepareSettings(s.ports);
    return activeValue(s.store[".env.app"] ?? "", "WORKER_CHROMIUM_PATH");
  };

  it("names an installed Chromium it found", async () => {
    expect(await run("/usr/bin/chromium")).toBe("/usr/bin/chromium");
  });

  it("names none when none is installed", async () => {
    expect(await run(null)).toBe(null);
  });

  it("never names Playwright's headless shell", async () => {
    expect(await run("/home/p/.cache/ms-playwright/chromium_headless_shell-1/chrome")).toBe(null);
  });

  it("never names a path that would end the line or start a comment", async () => {
    expect(await run("/opt/my chrome/chrome")).toBe(null);
  });

  it("keeps a browser Paul named", async () => {
    expect(await run("/usr/bin/chromium", "WORKER_CHROMIUM_PATH=/opt/chrome\n")).toBe(
      "/opt/chrome",
    );
  });
});

describe("prepareSettings on a later run (#794)", () => {
  // An owner file made before NS-473 still has the old storage key line; it is never touched.
  const FILLED_OWNER = "POSTGRES_PASSWORD=mine\nS3_SECRET_KEY=change-me\n";

  it("never touches a .env that exists, placeholders and all", async () => {
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": "" });
    await prepareSettings(s.ports);
    expect(s.store[".env"]).toBe(FILLED_OWNER);
  });

  it("changes nothing in a .env.app with every value set", async () => {
    const apps =
      "DATABASE_URL=postgres://northstar_app:mine@127.0.0.1:5432/northstar\nNORTHSTAR_SIGNIN_KEY_SHA256=abc\nVAULT_MASTER_KEY_FILE=/keys/vault.key\nANTHROPIC_API_KEY=sk-ant-mine-0123456789abcdef\nPUSH_VAPID_PUBLIC_KEY=pub\n# PUSH_VAPID_PRIVATE_KEY=change-me\n";
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": apps });
    const result = await prepareSettings(s.ports);
    expect([s.store[".env.app"], s.asked.length, s.vaultKeys.length, result.signinKeyMade]).toEqual(
      [apps, 0, 0, false],
    );
  });

  it("says no database password was made when DATABASE_URL already had one (NS-430)", async () => {
    const apps = "DATABASE_URL=postgres://northstar_app:mine@127.0.0.1:5432/northstar\n";
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": apps });
    expect((await prepareSettings(s.ports)).appPasswordSha256).toBe(null);
  });

  it("says a database password was made when the apps' file is made again (NS-430)", async () => {
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER });
    const result = await prepareSettings(s.ports);
    const written = /northstar_app:([0-9a-f]+)@/.exec(s.store[".env.app"] ?? "")?.[1] ?? "";
    expect([written.length, result.appPasswordSha256]).toEqual([48, sha256(written)]);
  });

  it("fills only the placeholders left in an existing .env.app", async () => {
    const apps = "NORTHSTAR_SIGNIN_KEY_SHA256=change-me\nNORTHSTAR_API_PORT=9999\n";
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": apps });
    await prepareSettings(s.ports);
    const out = s.store[".env.app"] ?? "";
    expect([
      activeValue(out, "NORTHSTAR_SIGNIN_KEY_SHA256")?.length,
      activeValue(out, "NORTHSTAR_API_PORT"),
    ]).toEqual([64, "9999"]);
  });

  it("asks for the Claude key again on a later start while it is still missing, and saves it", async () => {
    const s = memorySettings(
      {
        ".env.example": EXAMPLE,
        ".env": FILLED_OWNER,
        ".env.app": "ANTHROPIC_API_KEY=change-me\n",
      },
      { answer: KEY },
    );
    await prepareSettings(s.ports);
    expect([s.asked.length, activeValue(s.store[".env.app"] ?? "", "ANTHROPIC_API_KEY")]).toEqual([
      1,
      KEY,
    ]);
  });

  it("fills a placeholder on a Windows line end and keeps the line end, so the key shown works", async () => {
    const s = memorySettings({
      ".env.example": EXAMPLE,
      ".env": FILLED_OWNER,
      ".env.app": "NORTHSTAR_SIGNIN_KEY_SHA256=change-me\r\nNORTHSTAR_API_PORT=9999\r\n",
    });
    const result = await prepareSettings(s.ports);
    const out = s.store[".env.app"] ?? "";
    expect([
      result.signinKeyMade,
      /^NORTHSTAR_SIGNIN_KEY_SHA256=[0-9a-f]{64}\r$/m.test(out),
    ]).toEqual([true, true]);
  });

  it("shows no sign-in key when the placeholder line couldn't be filled", async () => {
    const s = memorySettings({
      ".env.example": EXAMPLE,
      ".env": FILLED_OWNER,
      ".env.app": "NORTHSTAR_SIGNIN_KEY_SHA256=change-me # note\n",
    });
    const result = await prepareSettings(s.ports);
    expect([result.signinKeyMade, s.printed.some((p) => p.startsWith("Your sign-in key"))]).toEqual(
      [false, false],
    );
  });

  it("says where to put the Claude key, not to start again, when there is no terminal", async () => {
    const s = memorySettings(
      {
        ".env.example": EXAMPLE,
        ".env": FILLED_OWNER,
        ".env.app": "ANTHROPIC_API_KEY=change-me\n",
      },
      { answer: null },
    );
    await prepareSettings(s.ports);
    expect([
      s.printed.includes(FIRST_RUN_WORDS.claudeNoTerminal),
      s.printed.includes(FIRST_RUN_WORDS.claudeSkipped),
    ]).toEqual([true, false]);
  });

  it("says so when it turns on notifications or names a browser in an existing file", async () => {
    const apps =
      "# PUSH_VAPID_PUBLIC_KEY=change-me\n# PUSH_VAPID_PRIVATE_KEY=change-me\n# PUSH_VAPID_SUBJECT=mailto:change-me@example.com\n# WORKER_CHROMIUM_PATH=/usr/bin/chromium\n";
    const s = memorySettings(
      { ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": apps },
      { browser: "/usr/bin/chromium" },
    );
    await prepareSettings(s.ports);
    expect([
      s.printed.includes(FIRST_RUN_WORDS.pushOn),
      s.printed.includes(FIRST_RUN_WORDS.browserFound("/usr/bin/chromium")),
    ]).toEqual([true, true]);
  });

  it("leaves push off when its lines are set empty", async () => {
    const apps = "PUSH_VAPID_PUBLIC_KEY=\nPUSH_VAPID_PRIVATE_KEY=\nPUSH_VAPID_SUBJECT=\n";
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER, ".env.app": apps });
    await prepareSettings(s.ports);
    expect([s.store[".env.app"], s.printed.includes(FIRST_RUN_WORDS.pushOn)]).toEqual([
      apps,
      false,
    ]);
  });

  it("never asks for a Claude key that is set", async () => {
    const s = memorySettings({
      ".env.example": EXAMPLE,
      ".env": FILLED_OWNER,
      ".env.app": `ANTHROPIC_API_KEY=${KEY}\n`,
    });
    await prepareSettings(s.ports);
    expect(s.asked.length).toBe(0);
  });

  it("keeps a vault key file that already exists", async () => {
    const s = memorySettings(
      {
        ".env.example": EXAMPLE,
        ".env": FILLED_OWNER,
        ".env.app": "VAULT_MASTER_KEY_FILE=change-me\n",
      },
      { vaultKeyExists: true },
    );
    await prepareSettings(s.ports);
    expect([
      s.vaultKeys.length,
      activeValue(s.store[".env.app"] ?? "", "VAULT_MASTER_KEY_FILE"),
    ]).toEqual([0, "/home/paul/.northstar/vault.key"]);
  });

  it("prints no sign-in key when its file appeared meanwhile, so the key shown is always the one kept", async () => {
    const s = memorySettings({ ".env.example": EXAMPLE, ".env": FILLED_OWNER });
    const create = s.ports.create;
    s.ports.create = async (name, text) => (name === ".env.app" ? false : create(name, text));
    const result = await prepareSettings(s.ports);
    expect([result.signinKeyMade, s.printed.some((p) => p.startsWith("Your sign-in key"))]).toEqual(
      [false, false],
    );
  });

  it("says how to get the example back when it is missing and a file is too", async () => {
    const s = memorySettings({});
    await prepareSettings(s.ports);
    expect([s.printed, s.store[".env"]]).toEqual([[FIRST_RUN_WORDS.noExample], undefined]);
  });
});

describe("the line fillers (#794)", () => {
  it("fills only a line holding the placeholder", () => {
    expect([
      fillLine("A=change-me\n", "A", "x"),
      fillLine("A=mine\n", "A", "x"),
      fillLine("# A=change-me\n", "A", "x"),
      fillLine("AB=change-me\n", "A", "x"),
    ]).toEqual(["A=x\n", "A=mine\n", "# A=change-me\n", "AB=change-me\n"]);
  });

  it("writes a value holding a dollar sign as it is, never as a replacement pattern", () => {
    expect(fillLine("A=change-me\nB=2\n", "A", "x$'y")).toBe("A=x$'y\nB=2\n");
  });

  it("never names a vault key file whose path holds a dollar sign or a space", async () => {
    for (const path of ["/home/a$'b/.northstar/vault.key", "/home/a b/vault.key"]) {
      const s = memorySettings({
        ".env.example": EXAMPLE,
        ".env": "",
        ".env.app": "VAULT_MASTER_KEY_FILE=change-me\n",
      });
      s.ports.vaultKeyFile = async () => path;
      await prepareSettings(s.ports);
      expect(activeValue(s.store[".env.app"] ?? "", "VAULT_MASTER_KEY_FILE")).toBe("change-me");
    }
  });

  it("fills only a link's placeholder password", () => {
    expect([
      fillUrlPassword("U=postgres://u:change-me@h/d\n", "U", "p"),
      fillUrlPassword("U=postgres://u:mine@h/d\n", "U", "p"),
    ]).toEqual(["U=postgres://u:p@h/d\n", "U=postgres://u:mine@h/d\n"]);
  });

  it("gives no push pair for bytes outside the curve", () => {
    expect(vapidPair(Buffer.alloc(32, 0))).toBe(null);
  });
});

describe("appLoginCommand (#794)", () => {
  const OWNER = "POSTGRES_USER=northstar\nPOSTGRES_DB=northstar\n";
  const apps = (url: string) => `DATABASE_URL=${url}\n`;
  const SALT = Buffer.alloc(16, 7);
  const PASSWORD = "plainpassword";
  const command = appLoginCommand(
    OWNER,
    apps(`postgres://northstar_app:${PASSWORD}@127.0.0.1:5432/northstar`),
    SALT,
  );

  it("runs psql in the database's container as the owner, through the one compose file", () => {
    expect([command?.program, command?.args.join(" ")]).toEqual([
      "docker",
      "compose -f docker-compose.yml exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U northstar -d northstar",
    ]);
  });

  it("sends only a SCRAM verifier, on its input, never the password", () => {
    expect([
      command?.input.includes(scramVerifier(PASSWORD, SALT)),
      command?.input.includes(PASSWORD),
      command?.args.join(" ").includes(PASSWORD),
    ]).toEqual([true, false, false]);
  });

  it("gives the password only while the login can't log in, so one Paul set stays", () => {
    expect(command?.input.includes("AND NOT rolcanlogin")).toBe(true);
  });

  it("gives a password this start just wrote even to a login that can log in (NS-430)", () => {
    const reset = appLoginCommand(
      OWNER,
      apps(`postgres://northstar_app:${PASSWORD}@127.0.0.1:5432/northstar`),
      SALT,
      sha256(PASSWORD),
    );
    expect([
      reset?.input.includes("AND NOT rolcanlogin"),
      reset?.input.includes(`WHERE rolname = 'northstar_app')`),
      reset?.input.includes(scramVerifier(PASSWORD, SALT)),
    ]).toEqual([false, true, true]);
  });

  it("keeps a login's own password when the file no longer holds the one this start wrote (NS-430)", () => {
    const edited = appLoginCommand(
      OWNER,
      apps(`postgres://northstar_app:${PASSWORD}@127.0.0.1:5432/northstar`),
      SALT,
      sha256("the-one-this-start-wrote"),
    );
    expect(edited?.input.includes("AND NOT rolcanlogin")).toBe(true);
  });

  it("does nothing without both files, for another login, or for the placeholder", () => {
    expect([
      appLoginCommand(null, apps("postgres://northstar_app:x@h/d"), SALT),
      appLoginCommand(OWNER, null, SALT),
      appLoginCommand(OWNER, apps("postgres://northstar:x@h/d"), SALT),
      appLoginCommand(OWNER, apps("postgres://northstar_app:change-me@h/d"), SALT),
    ]).toEqual([null, null, null, null]);
  });

  it("does nothing when the owner's name isn't a plain one", () => {
    expect(
      appLoginCommand("POSTGRES_USER=x; drop\n", apps("postgres://northstar_app:x@h/d"), SALT),
    ).toBe(null);
  });

  it("does nothing for a password outside printable ASCII, which its verifier couldn't match", () => {
    expect(appLoginCommand(OWNER, apps("postgres://northstar_app:p%C3%A9@h/d"), SALT)).toBe(null);
  });

  it("reads a percent-encoded password as the password itself", () => {
    const c = appLoginCommand(OWNER, apps("postgres://northstar_app:a%40b@h/d"), SALT);
    expect(c?.input.includes(scramVerifier("a@b", SALT))).toBe(true);
  });
});

describe("scramVerifier (#794)", () => {
  it("has Postgres's shape and holds no quote or dollar-quote tag", () => {
    const v = scramVerifier("pencil", Buffer.alloc(16, 1));
    expect([
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(v),
      v.includes("'"),
      v.includes("$northstar$"),
    ]).toEqual([true, false, false]);
  });

  it("matches RFC 7677's example keys for user pencil", () => {
    // RFC 7677 section 3's salt and rounds. The stored and server keys were worked out apart, with
    // Python's hashlib and hmac, from the same password and salt.
    const v = scramVerifier("pencil", Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64"));
    expect(v).toBe(
      "SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=",
    );
  });
});
