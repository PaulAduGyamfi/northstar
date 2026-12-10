// The stored read-only Google grant's own Desktop OAuth client (NS-320, ADR-0040 item 1), or null
// while it isn't set up (either unset or a placeholder): Settings then says how to set it up.
// Never the client the per-run consents use, so this grant can never pick up a write scope.
export function loadGoogleReadsClient(
  env: Record<string, string | undefined>,
): { clientId: string; clientSecret: string } | null {
  return loadClient(env, "GOOGLE_READS_OAUTH_CLIENT");
}

// The stored write grant's own Desktop OAuth client (NS-415, ADR-0052 item 1), or null while it
// isn't set up. It must not be the reads client or the per-run consents' client: Google keeps one
// grant per account and client, so sharing one would let a reconnect of either revoke the other,
// and a read path holding this client's grant could ask for a write scope.
export function loadGoogleWritesClient(
  env: Record<string, string | undefined>,
): { clientId: string; clientSecret: string } | null {
  const client = loadClient(env, "GOOGLE_WRITES_OAUTH_CLIENT");
  if (client === null) return null;
  const others = [env.GOOGLE_READS_OAUTH_CLIENT_ID, env.GOOGLE_OAUTH_CLIENT_ID].map(
    (v) => v?.trim() ?? "",
  );
  if (others.includes(client.clientId)) {
    // Name the settings, never a value.
    throw new Error(
      "GOOGLE_WRITES_OAUTH_CLIENT_ID must be its own client, not GOOGLE_READS_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_ID",
    );
  }
  return client;
}

function loadClient(
  env: Record<string, string | undefined>,
  prefix: "GOOGLE_READS_OAUTH_CLIENT" | "GOOGLE_WRITES_OAUTH_CLIENT",
): { clientId: string; clientSecret: string } | null {
  const id = env[`${prefix}_ID`]?.trim() ?? "";
  const secret = env[`${prefix}_SECRET`]?.trim() ?? "";
  const unset = (v: string) => v === "" || v.includes("change-me");
  if (unset(id) && unset(secret)) return null;
  if (unset(id) || unset(secret)) {
    // Name the settings, never a value.
    throw new Error(
      `${prefix}_ID and ${prefix}_SECRET must both be set, or both left as change-me`,
    );
  }
  if (!/^[A-Za-z0-9._-]{1,200}\.apps\.googleusercontent\.com$/.test(id)) {
    throw new Error(`${prefix}_ID must be a Google OAuth client id (…apps.googleusercontent.com)`);
  }
  return { clientId: id, clientSecret: secret };
}
