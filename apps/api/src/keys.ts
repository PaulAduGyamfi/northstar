import { createHash, randomBytes } from "node:crypto";

// `pnpm keys` (NS-295): a new sign-in key (ADR-0018) and extension token (ADR-0019), each with the
// SHA-256 line the apps' settings file needs. The key and token are printed once, for Paul to keep:
// nothing is stored, and only their SHA-256 goes in `.env.app`. Plain code with the random source
// passed in, so tests need no real randomness.

// 32 random bytes: as strong as the SHA-256 they're checked against.
const KEY_BYTES = 32;

export type NewKeys = {
  signinKey: string;
  signinKeySha256: string;
  extensionToken: string;
  extensionTokenSha256: string;
};

// The same hash the API checks with `keyMatches`: SHA-256 of the UTF-8 text, lowercase hex.
const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

// URL-safe base64 with no padding: one word, nothing a terminal or paste could break.
export function newKeys(random: (bytes: number) => Buffer = randomBytes): NewKeys {
  const signinKey = random(KEY_BYTES).toString("base64url");
  const extensionToken = random(KEY_BYTES).toString("base64url");
  return {
    signinKey,
    signinKeySha256: sha256Hex(signinKey),
    extensionToken,
    extensionTokenSha256: sha256Hex(extensionToken),
  };
}

// What `pnpm keys` prints: plain words and two steps, for someone who has never seen a settings file.
export function keysText(keys: NewKeys): string {
  return [
    "Here are your new Northstar keys. They are shown only once.",
    "",
    "Step 1. Keep these two somewhere safe, like your password manager:",
    "",
    `  Sign-in key:      ${keys.signinKey}`,
    `  Extension token:  ${keys.extensionToken}`,
    "",
    "  You type the sign-in key when you sign in to Northstar. You paste the extension token",
    "  into the browser extension's options, if you use it.",
    "",
    "Step 2. Open the file .env.app in the Northstar folder and set these two lines",
    "(replace the lines with the same names that are already there):",
    "",
    `  NORTHSTAR_SIGNIN_KEY_SHA256=${keys.signinKeySha256}`,
    `  NORTHSTAR_EXTENSION_TOKEN_SHA256=${keys.extensionTokenSha256}`,
    "",
    "Then restart Northstar's API (stop it with Ctrl-C if it is running, then run:",
    "pnpm --filter @northstar/api start), so it uses the new key.",
    "",
    "Running this again makes new keys, and the old ones stop working once you update .env.app.",
  ].join("\n");
}
