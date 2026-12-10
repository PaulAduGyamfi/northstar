import type { SealedGoogleWriteGrant, SealedSecret } from "@northstar/db";
import type { CandidateId, Result } from "@northstar/domain";
import type { MasterKey } from "./key.js";
import { openSecret, type VaultKeyMismatch, type VaultTampered } from "./open.js";
import { type SealDomain, sealSecret } from "./seal.js";
import type { VaultSecret } from "./secret.js";

// The stored Google write grant's sealing (NS-415, ADR-0052 item 2): the vault's envelope under its
// own domain, so a sealed write grant never opens as the read grant or a tenant password, or the
// other way round, and bound to the grant's own row id. Internal to @northstar/gateways: only
// src/google/writes.ts uses it (the boundary test).

const WRITE_GRANT_DOMAIN: SealDomain = "northstar-google-write-grant:v1";

// `grantId` is the row id the grant will be stored under (the caller makes it, then stores it).
export function sealGoogleWriteGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  grantId: string,
  refreshToken: VaultSecret,
): SealedSecret {
  return sealSecret(masterKey, candidateId, grantId, refreshToken, WRITE_GRANT_DOMAIN);
}

export function openGoogleWriteGrant(
  masterKey: MasterKey,
  candidateId: CandidateId,
  sealed: SealedGoogleWriteGrant,
): Result<VaultSecret, VaultKeyMismatch | VaultTampered> {
  return openSecret(
    masterKey,
    candidateId,
    { ...sealed, secretId: sealed.grantId, tenantKey: sealed.grantId, version: 1 },
    WRITE_GRANT_DOMAIN,
  );
}
