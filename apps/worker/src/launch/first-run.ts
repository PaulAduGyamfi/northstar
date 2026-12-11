import { createECDH, createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { isHeadlessShell } from "../browser-path.js";

// The first run of `pnpm start` (#794, Paul: "There shouldn't be anything for me to do besides
// login and test it out"). Before anything starts, the launcher makes what needs no person:
// - `.env` from `.env.example`'s first part, with a new database password and storage key;
// - `.env.app` from its "Apps" part, with a database login password, a sign-in key (printed
//   once; only its SHA-256 is kept), a vault master key file, a push key pair, the path of a
//   full Chromium already installed, and the Claude key Paul pastes once (or skips);
// - after the database updates, the app's database login (`appLoginCommand`).
// It never replaces a value: it fills only a line still holding the placeholder `change-me`, and a
// file that exists is never made again. No secret is printed but the sign-in key, once, and none
// is logged. Plain code over ports, so tests use a temp folder and fixed random bytes.

export const PLACEHOLDER = "change-me";
const APPS_MARKER = /^# =+ Apps: copy everything below into \.env\.app =+$/m;
// Where a push service may reach the sender (RFC 8292 `sub`): the project's public page, never
// anything about Paul.
export const VAPID_SUBJECT = "https://github.com/PaulAduGyamfi/northstar";
const VAPID_NAMES = ["PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY", "PUSH_VAPID_SUBJECT"];
// What a Claude key may hold: one line of these characters, so it can't add a setting.
const CLAUDE_KEY = /^[A-Za-z0-9_-]{20,300}$/;
// A path written into the settings: absolute, with no space, `#`, `$` or quote.
const SAFE_PATH = /^\/[A-Za-z0-9._/+@:-]+$/;
// The app's database login, the one `appLoginCommand` gives a password.
export const APP_ROLE = "northstar_app";

export type SettingsFile = ".env" | ".env.app" | ".env.example";

export type FirstRunPorts = {
  // A settings file's text, or null when there is none.
  read: (name: SettingsFile) => Promise<string | null>;
  // Makes a file that doesn't exist yet, readable by this user only; false when one exists.
  create: (name: ".env" | ".env.app", text: string) => Promise<boolean>;
  // Puts new text in a file that exists, readable by this user only.
  replace: (name: ".env.app", text: string) => Promise<void>;
  // Makes the vault key file (its folder too) with this text unless it exists; its path either way.
  vaultKeyFile: (text: string) => Promise<string>;
  random: (bytes: number) => Buffer;
  // An installed full Chromium or Chrome this user may run, or null.
  findBrowser: () => Promise<string | null>;
  // Asks for a secret without showing it as typed; null when there is no terminal to ask in.
  askSecret: (prompt: string) => Promise<string | null>;
  print: (text: string) => void;
};

export const FIRST_RUN_WORDS = {
  made: "Made your settings files (.env and .env.app). Keep them private.",
  askClaude:
    "Paste your Claude API key and press Enter. It won't show as you type.\nTo skip it, just press Enter: Northstar's AI steps stay off, and it asks again next time.",
  claudeSaved: "Saved your Claude key in .env.app.",
  claudeSkipped:
    "No Claude key, so Northstar's AI steps are off. To add one, stop Northstar with Ctrl-C and run pnpm start again: it will ask.",
  claudeNoTerminal:
    "No Claude key, so Northstar's AI steps are off. To add one, put it in ANTHROPIC_API_KEY in .env.app, then run: pnpm start",
  pushOn: "Turned on notifications: your browsers can get them once you allow it in Northstar.",
  browserFound: (path: string) =>
    `Found Chromium for sending the applications you approve: ${path}`,
  claudeBad:
    "That doesn't look like a Claude key, so it wasn't saved. Put it in ANTHROPIC_API_KEY in .env.app, then run: pnpm start",
  signinKey: (key: string) =>
    [
      "Your sign-in key. It is shown only this once: keep it in your password manager.",
      "",
      `  ${key}`,
      "",
      "Northstar keeps only its fingerprint. To make a new key later, run: pnpm keys",
    ].join("\n"),
  noExample:
    "Northstar couldn't find .env.example, so it made no settings files. To get it back, run: git checkout .env.example",
  loginFailed:
    "Northstar couldn't give its own database login a password. Try again with: pnpm start\n  To see the details, run: docker compose -f docker-compose.yml logs postgres",
};

// `appPasswordSha256`: the SHA-256 of the password this start wrote into DATABASE_URL (NS-430),
// else null. The app's login gets that password even when the role can already log in with an
// older one, but only while the file still holds exactly it (an edit since is Paul's own).
export type FirstRunResult = { signinKeyMade: boolean; appPasswordSha256: string | null };

export async function prepareSettings(ports: FirstRunPorts): Promise<FirstRunResult> {
  const [example, owner, apps] = await Promise.all([
    ports.read(".env.example"),
    ports.read(".env"),
    ports.read(".env.app"),
  ]);
  const parts = example === null ? null : splitExample(example);
  if (parts === null) {
    // Nothing to make the files from; the settings check then says what is missing.
    if (owner === null || apps === null) ports.print(FIRST_RUN_WORDS.noExample);
    return { signinKeyMade: false, appPasswordSha256: null };
  }
  let made = false;
  if (owner === null) made = (await ports.create(".env", fillOwner(parts.owner, ports))) || made;
  const created = apps === null;
  const filled = await fillApps(created ? parts.apps : apps, ports);
  if (created) {
    if (!(await ports.create(".env.app", filled.text))) {
      return { signinKeyMade: false, appPasswordSha256: null };
    }
    made = true;
  } else if (filled.text !== apps) {
    await ports.replace(".env.app", filled.text);
  }
  if (made) ports.print(FIRST_RUN_WORDS.made);
  // Printed only once the file holding its fingerprint is written.
  if (filled.signinKey !== null) ports.print(FIRST_RUN_WORDS.signinKey(filled.signinKey));
  return {
    signinKeyMade: filled.signinKey !== null,
    appPasswordSha256: filled.appPasswordSha256,
  };
}

// `.env.example`'s two parts: down to the "Apps" line (`.env`), and below it (`.env.app`).
export function splitExample(example: string): { owner: string; apps: string } | null {
  const match = APPS_MARKER.exec(example);
  if (match === null) return null;
  const end = match.index + match[0].length;
  return { owner: example.slice(0, match.index), apps: example.slice(end).replace(/^\n+/, "") };
}

function fillOwner(text: string, ports: FirstRunPorts): string {
  // Letters and digits only, so it needs no escaping in a postgres:// link.
  const password = ports.random(24).toString("hex");
  let out = fillLine(text, "POSTGRES_PASSWORD", password);
  out = fillUrlPassword(out, "DATABASE_MIGRATION_URL", password);
  return fillLine(out, "S3_SECRET_KEY", ports.random(24).toString("hex"));
}

async function fillApps(
  text: string,
  ports: FirstRunPorts,
): Promise<{ text: string; signinKey: string | null; appPasswordSha256: string | null }> {
  const appPassword = ports.random(24).toString("hex");
  let out = fillUrlPassword(text, "DATABASE_URL", appPassword);
  // Only its hash leaves: the launcher compares it with the file when the login is given.
  const appPasswordSha256 = out !== text ? sha256Hex(appPassword) : null;
  let signinKey: string | null = null;
  if (activeValue(out, "NORTHSTAR_SIGNIN_KEY_SHA256") === PLACEHOLDER) {
    const key = ports.random(32).toString("base64url");
    const next = fillLine(out, "NORTHSTAR_SIGNIN_KEY_SHA256", sha256Hex(key));
    // Shown only when its fingerprint was really written, so a key shown always works.
    if (next !== out) signinKey = key;
    out = next;
  }
  if (activeValue(out, "VAULT_MASTER_KEY_FILE") === PLACEHOLDER) {
    const path = await ports.vaultKeyFile(`${ports.random(32).toString("base64")}\n`);
    // A path that would end the line, start a comment or be read as a setting is never written.
    if (SAFE_PATH.test(path)) out = fillLine(out, "VAULT_MASTER_KEY_FILE", path);
  }
  out = fillVapid(out, ports);
  out = await fillBrowser(out, ports);
  // Asked on every start while it is missing, so the app can say "start it again; it will ask".
  // A skip is one Enter.
  if (activeValue(out, "ANTHROPIC_API_KEY") === PLACEHOLDER) {
    out = await askClaudeKey(out, ports);
  }
  return { text: out, signinKey, appPasswordSha256 };
}

async function askClaudeKey(text: string, ports: FirstRunPorts): Promise<string> {
  ports.print(FIRST_RUN_WORDS.askClaude);
  const asked = await ports.askSecret("Claude API key: ");
  if (asked === null) {
    // No terminal: starting again won't ask either.
    ports.print(FIRST_RUN_WORDS.claudeNoTerminal);
    return text;
  }
  const answer = asked.trim();
  if (answer === "") {
    ports.print(FIRST_RUN_WORDS.claudeSkipped);
    return text;
  }
  if (!CLAUDE_KEY.test(answer)) {
    ports.print(FIRST_RUN_WORDS.claudeBad);
    return text;
  }
  ports.print(FIRST_RUN_WORDS.claudeSaved);
  return fillLine(text, "ANTHROPIC_API_KEY", answer);
}

// The three push lines, only while none is set: `.env.example` has them commented out with the
// placeholder, and push is off until all three are there.
function fillVapid(text: string, ports: FirstRunPorts): string {
  if (VAPID_NAMES.some((name) => activeValue(text, name) !== null)) return text;
  const commented = (name: string) => new RegExp(`^# ${name}=[^\\r\\n]*(\\r?)$`, "m");
  if (!VAPID_NAMES.every((name) => commented(name).test(text))) return text;
  const pair = vapidPair(ports.random(32));
  if (pair === null) return text;
  const values = [pair.publicKey, pair.privateKey, VAPID_SUBJECT];
  // Said out loud, since an existing file gets it too.
  ports.print(FIRST_RUN_WORDS.pushOn);
  return VAPID_NAMES.reduce(
    (out, name, i) =>
      out.replace(commented(name), (_, end: string) => `${name}=${values[i]}${end}`),
    text,
  );
}

// The browser that sends approved applications, only while no line names one: a full Chromium or
// Chrome already on this computer (nothing is downloaded), never Playwright's headless shell,
// which can't hold the general form filler's network rules (ADR-0042).
async function fillBrowser(text: string, ports: FirstRunPorts): Promise<string> {
  const commented = /^# WORKER_CHROMIUM_PATH=[^\r\n]*(\r?)$/m;
  if (activeValue(text, "WORKER_CHROMIUM_PATH") !== null || !commented.test(text)) return text;
  const path = await ports.findBrowser();
  if (path === null || isHeadlessShell(path) || !SAFE_PATH.test(path)) return text;
  // Said out loud, since an existing file gets it too and it lets approved applications go out.
  ports.print(FIRST_RUN_WORDS.browserFound(path));
  return text.replace(commented, (_, end: string) => `WORKER_CHROMIUM_PATH=${path}${end}`);
}

// A P-256 pair from 32 random bytes, in the forms the worker's `loadVapidConfig` reads; null for
// the rare bytes outside the curve's range.
export function vapidPair(seed: Buffer): { publicKey: string; privateKey: string } | null {
  const ecdh = createECDH("prime256v1");
  try {
    ecdh.setPrivateKey(seed);
  } catch {
    return null;
  }
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: seed.toString("base64url"),
  };
}

// The value of a line `NAME=value` that isn't commented out, or null.
export function activeValue(text: string, name: string): string | null {
  const match = new RegExp(`^${name}=(.*)$`, "m").exec(text);
  return match === null ? null : (match[1] ?? "").trim();
}

// Fills `NAME=change-me`; any other value is kept.
export function fillLine(text: string, name: string, value: string): string {
  // The same placeholder `activeValue` sees (spaces around it, a Windows line end kept). A
  // function, so a `$` in the value is never read as a replacement pattern.
  return text.replace(
    new RegExp(`^${name}=[ \\t]*${PLACEHOLDER}[ \\t]*(\\r?)$`, "m"),
    (_, end: string) => `${name}=${value}${end}`,
  );
}

// Fills the password in `NAME=postgres://user:change-me@…`; any other password is kept.
export function fillUrlPassword(text: string, name: string, password: string): string {
  return text.replace(
    new RegExp(`^(${name}=postgres://[^:@/\\s]+:)${PLACEHOLDER}(@[^\\s]*)$`, "m"),
    (_, head: string, tail: string) => `${head}${password}${tail}`,
  );
}

const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

// ---- The app's database login ----

export type LoginCommand = { program: string; args: string[]; cwd: string; input: string };

// The command that gives the app's database login (NS-212: made by the updates with no password
// or login) the password in `.env.app`'s DATABASE_URL, only while it can't log in yet, so a
// password Paul set himself is never replaced. Null when there is nothing to do: no files, the
// URL isn't the app's login, the password is still the placeholder, or a name isn't plain.
// Only a SCRAM verifier goes to the database (its statement log never holds the password), on
// the command's input, never its arguments.
export function appLoginCommand(
  owner: string | null,
  apps: string | null,
  salt: Buffer,
  // The SHA-256 of the password this start wrote into DATABASE_URL (NS-430): the apps' file was
  // made again while the role kept an older one, so it gets this one even though it can log in.
  // Only when the file's password still is exactly that one: a password Paul set, or changed
  // since, is never replaced.
  writtenSha256: string | null = null,
): LoginCommand | null {
  if (owner === null || apps === null) return null;
  const url = activeValue(apps, "DATABASE_URL");
  const match = url === null ? null : /^postgres:\/\/([^:@/\s]+):([^@/\s]+)@/.exec(url);
  if (match === null || match[1] !== APP_ROLE) return null;
  let password: string;
  try {
    password = decodeURIComponent(match[2] ?? "");
  } catch {
    return null;
  }
  // Printable ASCII only: the verifier skips SASLprep, which leaves only those as they are.
  if (password === "" || password === PLACEHOLDER || !/^[\x21-\x7e]+$/.test(password)) return null;
  const user = activeValue(owner, "POSTGRES_USER") ?? "northstar";
  const db = activeValue(owner, "POSTGRES_DB") ?? "northstar";
  const plain = /^[a-z_][a-z0-9_]{0,62}$/;
  if (!plain.test(user) || !plain.test(db)) return null;
  const reset = writtenSha256 !== null && sha256Hex(password) === writtenSha256;
  const verifier = scramVerifier(password, salt);
  const sql = [
    "DO $northstar$ BEGIN",
    `  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}'${reset ? "" : " AND NOT rolcanlogin"}) THEN`,
    `    ALTER ROLE ${APP_ROLE} LOGIN PASSWORD '${verifier}';`,
    "  END IF;",
    "END $northstar$;",
    "",
  ].join("\n");
  return {
    program: "docker",
    args: [
      "compose",
      "-f",
      "docker-compose.yml",
      "exec",
      "-T",
      "postgres",
      "psql",
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      user,
      "-d",
      db,
    ],
    cwd: ".",
    input: sql,
  };
}

// Postgres's SCRAM-SHA-256 verifier (RFC 5802, RFC 7677) for a password of plain characters
// (ours are hex, so SASLprep leaves them as they are). Base64 holds no quote or dollar sign.
export function scramVerifier(password: string, salt: Buffer, iterations = 4096): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}

export const realRandom = (bytes: number) => randomBytes(bytes);
