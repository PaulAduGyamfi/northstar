// The stored read-only Google grant's own Desktop OAuth client (NS-320, ADR-0040 item 1), or null
// while it isn't set up (either unset or a placeholder): Settings then says how to set it up.
// Never the client the per-run consents use, so this grant can never pick up a write scope.
export function loadGoogleReadsClient(
  env: Record<string, string | undefined>,
): { clientId: string; clientSecret: string } | null {
  const id = env.GOOGLE_READS_OAUTH_CLIENT_ID?.trim() ?? "";
  const secret = env.GOOGLE_READS_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const unset = (v: string) => v === "" || v.includes("change-me");
  if (unset(id) && unset(secret)) return null;
  if (unset(id) || unset(secret)) {
    // Name the settings, never a value.
    throw new Error(
      "GOOGLE_READS_OAUTH_CLIENT_ID and GOOGLE_READS_OAUTH_CLIENT_SECRET must both be set, or both left as change-me",
    );
  }
  if (!/^[A-Za-z0-9._-]{1,200}\.apps\.googleusercontent\.com$/.test(id)) {
    throw new Error(
      "GOOGLE_READS_OAUTH_CLIENT_ID must be a Google OAuth client id (…apps.googleusercontent.com)",
    );
  }
  return { clientId: id, clientSecret: secret };
}
