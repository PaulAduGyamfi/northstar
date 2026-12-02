import type { SealedGoogleGrant, SealedSecret } from "@northstar/db";
import type { CandidateId, Result } from "@northstar/domain";
import type { MasterKey } from "./key.js";
import { openSecret, type VaultKeyMismatch, type VaultTampered } from "./open.js";
import { type SealDomain, sealSecret } from "./seal.js";
import type { VaultSecret } from "./secret.js";

// The stored read-only Google grant's sealing (NS-320, ADR-0040): the vault's envelope under its
// own domain, so a sealed grant never opens as a tenant password or the other way round, and
// bound to the grant's own row id, so an older sealed grant can't be swapped into a newer row.
// Internal to @northstar/gateways: only src/google/ uses it (a boundary test).

const GRANT_DOMAIN: SealDomain = "northstar-google-grant:v1";

// `grantId` is the row id the grant will be stored under (the caller makes it, then stores it).
export function sealGoogleGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  grantId: string,
  refreshToken: VaultSecret,
): SealedSecret {
  return sealSecret(masterKey, candidateId, grantId, refreshToken, GRANT_DOMAIN);
}

export function openGoogleGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  sealed: SealedGoogleGrant,
): Result<VaultSecret, VaultKeyMismatch | VaultTampered> {
  return openSecret(
    masterKey,
    candidateId,
    { ...sealed, secretId: sealed.grantId, tenantKey: sealed.grantId, version: 1 },
    GRANT_DOMAIN,
  );
}
