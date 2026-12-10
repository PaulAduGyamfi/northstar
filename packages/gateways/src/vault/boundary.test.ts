import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as gateways from "../index.js";

// CRD-002 / ADR-0010 item 2: only the Apply Gateway can decrypt. The decrypt module
// (src/vault/open.ts) is internal to this package: nothing outside packages/gateways/src imports
// it, and the package's public entry doesn't export it.

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const LOCAL_ONLY = ["data", "private", "exports", "build", "coverage"];

// The tests below that read every source file in the repository get their own time limit
// (NS-258): alone they take well under a second, but CI runs every package's tests at once and
// one walk took 5,025 ms against vitest's 5,000 ms default. A slow disk, not a slow check.
const REPO_WALK_TIMEOUT_MS = 30_000;

// Every TypeScript and JavaScript source in the repo, skipping builds, dependencies and dot
// folders (NS-245: the whole tree, so a file in a new top-level folder can't slip past).
async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    // Gitignored top-level folders (Paul's data and local build output): not code, and scanning
    // them would fail on his machine but not in CI.
    if (dir === repoRoot && LOCAL_ONLY.includes(e.name)) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sources(path)));
    else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(e.name)) out.push(path);
  }
  return out;
}

// An import or require of a path ending in vault/open (with or without an extension).
const IMPORTS_OPEN = /(from\s+|import\s*\(\s*|require\s*\(\s*)["'][^"']*vault\/open(\.[a-z]+)?["']/;

const allSources = (): Promise<string[]> => sources(repoRoot);

// An import, re-export, side-effect import or require of @northstar/gateways, or of its folder
// by a relative path (NS-245).
const IMPORTS_GATEWAYS =
  /(from\s+|import\s+|import\s*\(\s*|require\s*\(\s*)["'][^"']*(@northstar\/gateways|packages\/gateways)(\/[^"']*)?["']/;

// Files (relative to the repo root) where a pattern is found, outside the allowed ones.
async function offenders(pattern: RegExp, allowed: (rel: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  for (const file of await allSources()) {
    const rel = relative(repoRoot, file).split(sep).join("/");
    if (allowed(rel)) continue;
    if (pattern.test(await readFile(file, "utf8"))) found.push(rel);
  }
  return found;
}

const VAULT_DIR = "packages/gateways/src/vault/";
const isVaultTest = (rel: string) => rel.startsWith(VAULT_DIR) && rel.endsWith(".test.ts");

// Each way to decrypt without useTenantPassword's audit and lock check, with the only files
// allowed to use it (security review of NS-122: an exported key or sealed rows plus ten lines of
// node:crypto would be a decrypt path of its own).
const DECRYPT = /\bcreateDecipheriv\b/;
const KEY_BYTES = /\bkeyBytes\b/;
// The sealed-row table, but not the `vault_secret.stored` event or `vault_secret:<id>` aggregate.
// The reveal path: the gateway function, its port, and the database function it wraps.
const REVEAL = /\b(revealTenantPassword|dbRevealPorts|revealSealedSecret|approveRevealWithin)\b/;
const SEALED_ROWS = /\bvaultSecret\b|\bvault_secret\b(?![.:])/;
// The opening under a decision id the caller names (NS-122). An account step must use the
// run-bound useAccountPassword / openAccountSecret instead (NS-322 slice 3c), so nothing beyond
// the vault's own files and the port that binds it may name these.
const UNBOUND_OPEN = /\b(useTenantPassword|openSealedSecret)\b/;

describe("the vault's decrypt boundary (CRD-002)", () => {
  it(
    "no file outside packages/gateways/src imports the decrypt module",
    async () => {
      const found = await offenders(IMPORTS_OPEN, (rel) =>
        rel.startsWith("packages/gateways/src/"),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only src/vault/open.ts calls createDecipheriv",
    async () => {
      const found = await offenders(
        DECRYPT,
        (rel) => rel === `${VAULT_DIR}open.ts` || rel === `${VAULT_DIR}boundary.test.ts`,
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the vault's key, seal and open modules read the master key's bytes",
    async () => {
      const allowed = ["key.ts", "seal.ts", "open.ts"].map((f) => VAULT_DIR + f);
      const found = await offenders(KEY_BYTES, (rel) => allowed.includes(rel) || isVaultTest(rel));
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the vault's write path in packages/db reads sealed rows",
    async () => {
      const allowed = ["vault-schema.ts", "vault-write.ts", "vault.test.ts"].map(
        (f) => `packages/db/src/${f}`,
      );
      const found = await offenders(
        SEALED_ROWS,
        (rel) => allowed.includes(rel) || rel === `${VAULT_DIR}boundary.test.ts`,
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the vault's own files name the opening under a caller's decision id",
    async () => {
      const allowed = [
        "packages/db/src/vault-write.ts",
        "packages/db/src/index.ts",
        "packages/db/src/vault.test.ts",
        "packages/db/src/vault-reveal.test.ts",
        `${VAULT_DIR}open.ts`,
        `${VAULT_DIR}vault-db.test.ts`,
        `${VAULT_DIR}boundary.test.ts`,
        // dbVaultPorts binds the database to the vault's ports; it never opens anything itself.
        "packages/gateways/src/apply/ports.ts",
      ];
      const found = await offenders(UNBOUND_OPEN, (rel) => allowed.includes(rel));
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  // The account steps open and seal only through the run-bound paths (NS-322 slices 3c, 3d-1).
  it(
    "nothing in the account steps names the vault's unbound opening or seal",
    async () => {
      const ACCOUNT_DIR = "packages/gateways/src/apply/accounts/";
      const found = await offenders(
        /\b(useTenantPassword|openSealedSecret|storeTenantPassword|storeSealedSecret)\b/,
        (rel) => !rel.startsWith(ACCOUNT_DIR),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it("the unbound-opening check would catch a caller", () => {
    expect([
      UNBOUND_OPEN.test("await useTenantPassword(ports, key, input)"),
      UNBOUND_OPEN.test("ports.openSealedSecret(input)"),
      UNBOUND_OPEN.test("await useAccountPassword(ports, key, input)"),
    ]).toEqual([true, true, false]);
  });

  // Paul's reveal (NS-182, ADR-0024) makes and uses its own approval, so whoever can call it can
  // reveal. Its only caller is the API's reveal route, after a fresh passkey check (NS-230,
  // added with Paul's approval); nothing else outside the vault and its tests may name it.
  it(
    "only the vault's own files name the reveal path",
    async () => {
      const allowed = [
        "packages/db/src/vault-write.ts",
        "packages/db/src/approval-write.ts",
        "packages/db/src/index.ts",
        "packages/db/src/vault-reveal.test.ts",
        `${VAULT_DIR}reveal.ts`,
        `${VAULT_DIR}reveal-db.test.ts`,
        `${VAULT_DIR}boundary.test.ts`,
        "packages/gateways/src/index.ts",
        // The one API file: it checks the session, a passkey assertion made within a minute, the
        // vault switch and the rate limit before it calls revealTenantPassword.
        "apps/api/src/vault-reveal.ts",
      ];
      const found = await offenders(REVEAL, (rel) => allowed.includes(rel));
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  // The API holds a session for Paul, so anything there that reaches the gateways package is one
  // step from the reveal path. Only the reveal route, its test and bin.ts (which wires the key
  // loader into it) may import it (NS-245); the rest of the API talks to packages/db.
  it(
    "only the reveal route, its test and bin.ts import @northstar/gateways in apps/api",
    async () => {
      const allowed = ["vault-reveal.ts", "vault-reveal.test.ts", "bin.ts"].map(
        (f) => `apps/api/src/${f}`,
      );
      const found = await offenders(
        IMPORTS_GATEWAYS,
        (rel) => !rel.startsWith("apps/api/") || allowed.includes(rel),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it("the gateways import check would catch each way to import it", () => {
    expect([
      IMPORTS_GATEWAYS.test(`import { loadVaultKey } from "@northstar/gateways";`),
      IMPORTS_GATEWAYS.test(`import * as g from "@northstar/gateways";`),
      IMPORTS_GATEWAYS.test(`export * from "@northstar/gateways";`),
      IMPORTS_GATEWAYS.test(`import g from "../../node_modules/@northstar/gateways";`),
      IMPORTS_GATEWAYS.test(`import "@northstar/gateways/src/vault/reveal.js";`),
      IMPORTS_GATEWAYS.test(`const g = await import("@northstar/gateways");`),
      IMPORTS_GATEWAYS.test(`const g = require("../../../packages/gateways/src/index.js");`),
      IMPORTS_GATEWAYS.test(`import { x } from "@northstar/db";`),
    ]).toEqual([true, true, true, true, true, true, true, false]);
  });

  it("the reveal check would catch a caller", () => {
    expect([
      REVEAL.test("await revealTenantPassword(ports, key, input)"),
      REVEAL.test("dbRevealPorts(db)"),
      REVEAL.test("revealSealedSecret(db, input)"),
      REVEAL.test("approveRevealWithin(tx, span, c, t)"),
    ]).toEqual([true, true, true, true]);
  });

  it("the checks above would catch each way in", () => {
    expect([
      DECRYPT.test(`const d = createDecipheriv("aes-256-gcm", k, iv);`),
      KEY_BYTES.test("const raw = keyBytes(key);"),
      SEALED_ROWS.test("db.select().from(vaultSchema.vaultSecret)"),
      SEALED_ROWS.test("select * from vault_secret"),
      SEALED_ROWS.test(`"vault_secret.stored"`),
    ]).toEqual([true, true, true, true, false]);
  });

  it("the check above would catch an import of the decrypt module", () => {
    expect(
      IMPORTS_OPEN.test(`import { openSecret } from "@northstar/gateways/src/vault/open.js";`),
    ).toBe(true);
  });

  it("@northstar/gateways doesn't export a decrypt function", () => {
    const names = Object.keys(gateways);
    expect(names.filter((n) => /^(openSecret|useTenantPassword)$|decrypt/i.test(n))).toEqual([]);
  });
});

// The stored read-only Google grant (NS-320, ADR-0040): opened only by src/google/, its table read
// only through packages/db's grant files, and Google called with the global fetch, never a port a
// caller could pass to see the refresh token.
const OPENS_GRANT = /\bopenGoogleGrant\b/;
const GRANT_ROWS = /\bgoogleGrant\b|\bgoogle_grant\b(?![_:])/;
// Any port shaped like fetch, whatever its name (as the mail boundary's check).
const FETCH_PORT = /\btypeof\s+(globalThis\.)?fetch\b|=>\s*Promise<\s*Response\s*>/;
const GRANT_DB = ["google-grant-schema.ts", "google-grant-write.ts", "google-grant.test.ts"].map(
  (f) => `packages/db/src/${f}`,
);
const inGoogle = (rel: string) => rel.startsWith("packages/gateways/src/google/");

describe("the stored Google grant's boundary (NS-320)", () => {
  it(
    "only the grant's vault module and src/google/ name its opening",
    async () => {
      const found = await offenders(
        OPENS_GRANT,
        (rel) =>
          rel === `${VAULT_DIR}google-grant.ts` ||
          rel === `${VAULT_DIR}boundary.test.ts` ||
          inGoogle(rel),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only packages/db's grant files read the sealed grant table",
    async () => {
      const found = await offenders(
        GRANT_ROWS,
        (rel) => GRANT_DB.includes(rel) || rel === `${VAULT_DIR}boundary.test.ts`,
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "no file in src/google/ takes a fetch port",
    async () => {
      const found = await offenders(
        FETCH_PORT,
        (rel) => !inGoogle(rel) || rel.endsWith(".test.ts"),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it("the checks above would catch each way in", () => {
    expect([
      OPENS_GRANT.test("openGoogleGrant(key, c, sealed)"),
      GRANT_ROWS.test("db.select().from(googleGrantSchema.googleGrant)"),
      GRANT_ROWS.test("select * from google_grant"),
      GRANT_ROWS.test("google_grant_event"),
      FETCH_PORT.test("fetch: typeof fetch;"),
      FETCH_PORT.test("http?: (url: string) => Promise<Response>"),
      FETCH_PORT.test("send: typeof globalThis.fetch"),
    ]).toEqual([true, true, true, false, true, true, true]);
  });

  it("@northstar/gateways doesn't export the grant's sealing or opening", () => {
    const names = Object.keys(gateways);
    expect(names.filter((n) => /GoogleGrant$/.test(n) && /^(open|seal)/.test(n))).toEqual([]);
  });
});

// The stored Google write grant (NS-415, ADR-0052): sealed and opened only by its own vault module
// and src/google/writes.ts, its table read only through packages/db's write-grant files, and its
// raw access token unwrapped only into the two writers' own token types. The read path never
// names any of it, so a read can never hold a token that writes.
const OPENS_WRITE_GRANT = /\b(open|seal)GoogleWriteGrant\b/;
const WRITE_GRANT_ROWS = /\bgoogleWriteGrant\b|\bgoogle_write_grant\b(?![_:])/;
const RAW_WRITE_TOKEN = /\bgoogleWriteAccess\b|\bGoogleWriteToken\b/;
const NAMES_WRITE_GRANT =
  /GoogleWrite|google_write|google_writes|storedComposeAccess|storedCalendarAccess|writes\.js/;
const WRITE_GRANT_DB = [
  "google-write-grant-schema.ts",
  "google-write-grant-write.ts",
  "google-write-grant.test.ts",
].map((f) => `packages/db/src/${f}`);
const GOOGLE_DIR = "packages/gateways/src/google/";
// The read grant's own files and the worker's read loop: none may reach the write grant.
const READ_PATH = [
  `${GOOGLE_DIR}reads.ts`,
  `${GOOGLE_DIR}connect.ts`,
  `${VAULT_DIR}google-grant.ts`,
  "apps/worker/src/activities/google-reads.ts",
  "apps/worker/src/workflows/google-reads.ts",
  "apps/worker/src/verification-port.ts",
];

describe("the stored Google write grant's boundary (NS-415)", () => {
  it(
    "only its vault module and src/google/writes.ts seal or open it",
    async () => {
      const found = await offenders(OPENS_WRITE_GRANT, (rel) =>
        [
          `${VAULT_DIR}google-write-grant.ts`,
          `${VAULT_DIR}boundary.test.ts`,
          `${GOOGLE_DIR}writes.ts`,
          `${GOOGLE_DIR}writes.test.ts`,
        ].includes(rel),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only packages/db's write-grant files read its table",
    async () => {
      const found = await offenders(
        WRITE_GRANT_ROWS,
        (rel) => WRITE_GRANT_DB.includes(rel) || rel === `${VAULT_DIR}boundary.test.ts`,
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the two writers' stored-token modules unwrap its access token",
    async () => {
      const found = await offenders(RAW_WRITE_TOKEN, (rel) =>
        [
          `${GOOGLE_DIR}writes.ts`,
          `${GOOGLE_DIR}writes.test.ts`,
          "packages/gateways/src/mail/stored.ts",
          "packages/gateways/src/calendar/stored.ts",
          `${VAULT_DIR}boundary.test.ts`,
        ].includes(rel),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the grants' own vault modules and the seal name a grant's seal domain",
    async () => {
      // Naming the domain is the other way to open a grant (`openSecret` with it), which the
      // checks on the opening functions' names wouldn't see (NS-415 security review).
      const found = await offenders(/northstar-google-(write-)?grant/, (rel) =>
        [
          `${VAULT_DIR}google-grant.ts`,
          `${VAULT_DIR}google-write-grant.ts`,
          `${VAULT_DIR}seal.ts`,
          `${VAULT_DIR}boundary.test.ts`,
        ].includes(rel),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "no file of the API takes a writer's token from the write grant",
    async () => {
      // The API connects and disconnects it (slice 2); writing goes only through the worker's loops.
      const found = await offenders(
        /\bstored(Compose|Calendar)Access\b|\bGoogleWritePorts\b/,
        (rel) => !rel.startsWith("apps/api/"),
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "only the gateway and the API's wiring name the write grant's connect and revoke steps",
    async () => {
      // Slice 2: bin.ts binds them to the connect endpoints; nothing else anywhere calls them.
      const found = await offenders(
        /\b(finishGoogleWriteConnect|revokeGoogleWriteGrant|googleWriteConsentUrl)\b/,
        (rel) =>
          rel.startsWith("packages/gateways/src/google/") ||
          rel === "packages/gateways/src/index.ts" ||
          rel === "packages/gateways/src/vault/boundary.test.ts" ||
          rel === "apps/api/src/bin.ts",
      );
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it("the read grant's files and the worker's read loop never name the write grant", async () => {
    const found: string[] = [];
    for (const rel of READ_PATH) {
      if (NAMES_WRITE_GRANT.test(await readFile(join(repoRoot, rel), "utf8"))) found.push(rel);
    }
    expect(found).toEqual([]);
  });

  it("the checks above would catch each way in", () => {
    expect([
      OPENS_WRITE_GRANT.test("openGoogleWriteGrant(key, c, sealed)"),
      OPENS_WRITE_GRANT.test("sealGoogleWriteGrant(key, c, id, s)"),
      WRITE_GRANT_ROWS.test("db.select().from(googleWriteGrantSchema.googleWriteGrant)"),
      WRITE_GRANT_ROWS.test("select * from google_write_grant"),
      WRITE_GRANT_ROWS.test("google_write_grant_event"),
      RAW_WRITE_TOKEN.test("const t = await googleWriteAccess(p, c)"),
      RAW_WRITE_TOKEN.test("token: GoogleWriteToken"),
      NAMES_WRITE_GRANT.test("import { storedComposeAccess } from '@northstar/gateways'"),
      NAMES_WRITE_GRANT.test("readGoogleGrantStatus(db, c)"),
    ]).toEqual([true, true, true, true, false, true, true, true, false]);
  });

  it("@northstar/gateways exports neither its sealing, its opening nor its raw token", () => {
    const names = Object.keys(gateways);
    expect(
      names.filter(
        (n) =>
          /^(open|seal)GoogleWriteGrant$/.test(n) ||
          n === "googleWriteAccess" ||
          n === "GoogleWriteToken",
      ),
    ).toEqual([]);
  });
});
