import { z } from "zod";

export type ApiConfig = {
  // SHA-256 (hex) of Paul's sign-in key. The key itself is never stored anywhere.
  signinKeySha256: string;
  port: number;
  // The web app's origin: the only Origin a POST may come from.
  webOrigin: string;
};

// An origin as a browser sends it: scheme, host, optional port, nothing after.
const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

const MESSAGES: Record<string, string> = {
  NORTHSTAR_SIGNIN_KEY_SHA256:
    "NORTHSTAR_SIGNIN_KEY_SHA256 must be the SHA-256 of your sign-in key (64 lowercase hex)",
  NORTHSTAR_API_PORT: "NORTHSTAR_API_PORT must be a port from 1024 to 65535",
  NORTHSTAR_WEB_ORIGIN:
    "NORTHSTAR_WEB_ORIGIN must be an http(s) origin such as http://northstar.localhost:3100",
};

const Env = z.object({
  NORTHSTAR_SIGNIN_KEY_SHA256: z.string().regex(/^[0-9a-f]{64}$/),
  NORTHSTAR_API_PORT: z.coerce.number().int().min(1024).max(65535).default(8787),
  // Its own *.localhost name, not 127.0.0.1: cookies are scoped by host, not port, so on
  // 127.0.0.1 the session cookie would reach every other local service (ADR-0018).
  NORTHSTAR_WEB_ORIGIN: z.string().regex(ORIGIN).default("http://northstar.localhost:3100"),
});

// The one place the API reads settings. Callers pass the environment in, so only bin.ts touches
// process.env (AGENTS.md: one typed config module).
export function loadApiConfig(env: Record<string, string | undefined>): ApiConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Name the setting, never its value.
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new Error(names.map((n) => MESSAGES[n] ?? `${n} is invalid`).join("; "));
  }
  return {
    signinKeySha256: parsed.data.NORTHSTAR_SIGNIN_KEY_SHA256,
    port: parsed.data.NORTHSTAR_API_PORT,
    webOrigin: parsed.data.NORTHSTAR_WEB_ORIGIN,
  };
}

const ExtensionHash = z.string().regex(/^[0-9a-f]{64}$/);

// The extension token's SHA-256 (NS-128), or null to leave the extension off: unset or still
// change-me means every extension request is refused, so sign-in works without it.
export function loadExtensionTokenHash(env: Record<string, string | undefined>): string | null {
  const raw = env.NORTHSTAR_EXTENSION_TOKEN_SHA256;
  if (raw === undefined || raw === "" || raw === "change-me") return null;
  const parsed = ExtensionHash.safeParse(raw);
  if (!parsed.success) {
    // Name the setting, never its value.
    throw new Error(
      "NORTHSTAR_EXTENSION_TOKEN_SHA256 must be the SHA-256 of the extension token (64 lowercase hex), or change-me to leave the extension off",
    );
  }
  return parsed.data;
}

// The stored read-only Google grant's own OAuth client (NS-320): one loader, shared with the
// worker, lives in packages/domain.
export { loadGoogleReadsClient, loadGoogleWritesClient } from "@northstar/domain";

// A P-256 public point as base64url: 65 bytes starting 0x04, so "B" then 86 characters.
const PushPublicKey = z.string().regex(/^B[A-Za-z0-9_-]{86}$/);

// The VAPID public key the browser subscribes with (NS-193, ADR-0032), or null while push isn't
// set up (unset or a placeholder). The API never reads the private key: only the sender does.
export function loadPushPublicKey(env: Record<string, string | undefined>): string | null {
  const raw = env.PUSH_VAPID_PUBLIC_KEY?.trim();
  if (raw === undefined || raw === "" || raw.includes("change-me")) return null;
  const parsed = PushPublicKey.safeParse(raw);
  if (!parsed.success) {
    // Name the setting, never its value.
    throw new Error(
      "PUSH_VAPID_PUBLIC_KEY must be a P-256 public key in base64url (87 characters)",
    );
  }
  return parsed.data;
}

// Whether the interview brief may be summarized by the model (NS-283 slice 6): INTERVIEW_BRIEF_SUMMARY
// is `on` or `off`, off when unset. Any other value stops the API by name: a typo must never read
// as on. The route still asks its own switch, the anthropic breaker and the spend cap every call.
export function loadBriefSummary(env: Record<string, string | undefined>): boolean {
  const raw = env.INTERVIEW_BRIEF_SUMMARY?.trim();
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new Error("INTERVIEW_BRIEF_SUMMARY must be on or off");
}

// Whether Paul's "Draft a note" may call the outreach-draft route (NS-538 slice 4b-3, ADR-0016
// item 8): OUTREACH_DRAFT is `on` or `off`, off when unset, until Paul records the route. Any other
// value stops the API by name: a typo must never read as on. The route still asks its own switch,
// the anthropic breaker and the spend cap every call.
export function loadOutreachDraft(env: Record<string, string | undefined>): boolean {
  const raw = env.OUTREACH_DRAFT?.trim();
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new Error("OUTREACH_DRAFT must be on or off");
}

// Whether the public Career DNA preview is served (NS-540, ADR-0086 item 1): PUBLIC_CAREER_DNA is
// `on` or `off`, off when unset. Any other value stops the API by name, like the other switches:
// a typo must never read as on. Off, its endpoint isn't registered (the same 404 as any unknown
// route); the `agent:career-dna-preview` kill switch pauses it while on.
export function loadPublicCareerDna(env: Record<string, string | undefined>): boolean {
  const raw = env.PUBLIC_CAREER_DNA?.trim();
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new Error("PUBLIC_CAREER_DNA must be on or off");
}

// The preview spends on strangers' uploads, so it never runs without its own daily cap
// (ADR-0086 item 5): on with no `career-dna-preview` cap in LLM_ROUTE_DAILY_CAPS_USD stops the API.
// On without a real Anthropic key stops it too, rather than answer every upload with an error.
export function requirePreviewCap(on: boolean, capUsd: number | null, realKey: boolean): void {
  if (!on) return;
  if (capUsd === null) {
    throw new Error(
      "PUBLIC_CAREER_DNA=on needs a career-dna-preview cap in LLM_ROUTE_DAILY_CAPS_USD",
    );
  }
  if (!realKey) throw new Error("PUBLIC_CAREER_DNA=on needs a real ANTHROPIC_API_KEY");
}

// Whether "Draft it" on the Profile grade's text fixes may call the profile-copy-draft route
// (NS-558 slice 2, ADR-0016 item 8): PROFILE_COPY_DRAFT is `on` or `off`, off when unset, until
// Paul records the route. Any other value stops the API by name: a typo must never read as on.
// The route still asks its own switch, the anthropic breaker and the spend cap every call.
export function loadProfileCopyDraft(env: Record<string, string | undefined>): boolean {
  const raw = env.PROFILE_COPY_DRAFT?.trim();
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new Error("PROFILE_COPY_DRAFT must be on or off");
}

// The settings bin.ts used to read from the environment one by one (NS-430): picked here by name,
// once, so the rest of the app reads them only through this result. Values are passed on as they
// are; each one's own loader or check (loadLlmBudget, loadLlmConfig, isRealKey, the vault's key
// reader) still decides what it means.
export type ApiRuntime = {
  anthropicKey: string | undefined;
  vaultKeyFile: string | undefined;
  // True when the vault key's file is named, not the example's placeholder (as the worker reads it).
  vaultKeyNamed: boolean;
  alertTimeZone: string;
  llmCaps: {
    LLM_DAILY_CAP_USD: string | undefined;
    LLM_MONTHLY_CAP_USD: string | undefined;
    LLM_ROUTE_DAILY_CAPS_USD: string | undefined;
  };
};

export function loadApiRuntime(env: Record<string, string | undefined>): ApiRuntime {
  const vaultKeyFile = env.VAULT_MASTER_KEY_FILE;
  return {
    anthropicKey: env.ANTHROPIC_API_KEY,
    vaultKeyFile,
    vaultKeyNamed: vaultKeyFile !== undefined && vaultKeyFile !== "change-me",
    alertTimeZone: (env.ALERT_TIME_ZONE ?? "").trim(),
    llmCaps: {
      LLM_DAILY_CAP_USD: env.LLM_DAILY_CAP_USD,
      LLM_MONTHLY_CAP_USD: env.LLM_MONTHLY_CAP_USD,
      LLM_ROUTE_DAILY_CAPS_USD: env.LLM_ROUTE_DAILY_CAPS_USD,
    },
  };
}
