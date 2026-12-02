import type { SealedGoogleGrant, SealedSecret } from "@northstar/db";
import type { CandidateId, Result } from "@northstar/domain";
import type { MasterKey } from "./key.js";
import { openSecret, type VaultKeyMismatch, type VaultTampered } from "./open.js";
import { sealSecret } from "./seal.js";
import type { VaultSecret } from "./secret.js";

// The stored read-only Google grant's sealing (NS-320, ADR-0040): the vault's envelope, its own
// associated data, so a sealed grant can't be opened as a tenant's password or the other way
// round. Internal to @northstar/gateways: only src/google/ uses it (a boundary test).

export const GOOGLE_GRANT_KEY = "google:reads";

export function sealGoogleGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  refreshToken: VaultSecret,
): SealedSecret {
  return sealSecret(masterKey, candidateId, GOOGLE_GRANT_KEY, refreshToken);
}

export function openGoogleGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  sealed: SealedGoogleGrant,
): Result<VaultSecret, VaultKeyMismatch | VaultTampered> {
  return openSecret(masterKey, candidateId, {
    ...sealed,
    secretId: sealed.grantId,
    tenantKey: GOOGLE_GRANT_KEY,
    version: 1,
  });
}
