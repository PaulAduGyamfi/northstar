import { createDecipheriv } from "node:crypto";
import type {
  AccountOpenInput,
  ClaimNotLive,
  InvalidVaultInput,
  NotApproved,
  NotThisAccount,
  OpenInput,
  SealedVersion,
  SecretNotFound,
  VaultLocked,
} from "@northstar/db";
import { type CandidateId, err, ok, type Result } from "@northstar/domain";
import { keyBytes, type MasterKey } from "./key.js";
import { associatedData, type SealDomain } from "./seal.js";
import { VaultSecret } from "./secret.js";

// Opening a vault secret (NS-122, CRD-002/003). The only decrypt in Northstar. This module is
// internal to @northstar/gateways: it is never exported from the package, and a boundary test
// fails if any file outside packages/gateways/src imports it. The database records the access
// before handing out the sealed row, so every attempt is audited, including one that then fails
// to decrypt.

// The row was wrapped by another master key.
export type VaultKeyMismatch = { kind: "VaultKeyMismatch" };
// The row doesn't decrypt under its own key: changed, or copied from another tenant.
export type VaultTampered = { kind: "VaultTampered" };
export type OpenError =
  | InvalidVaultInput
  | NotApproved
  | VaultLocked
  | SecretNotFound
  | VaultKeyMismatch
  | VaultTampered;

export type OpenPorts = {
  openSealedSecret: (
    input: OpenInput,
  ) => Promise<
    Result<SealedVersion, InvalidVaultInput | NotApproved | VaultLocked | SecretNotFound>
  >;
};

function decrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  tag: Uint8Array,
  aad: Buffer,
): Buffer | null {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    // GCM refuses a wrong key, tag, IV, AAD or ciphertext the same way; say only that.
    return null;
  }
}

// Decrypts one sealed row. Pure: no I/O, no audit (useTenantPassword does that first).
export function openSecret(
  masterKey: MasterKey,
  candidateId: CandidateId,
  sealed: SealedVersion,
  domain?: SealDomain,
): Result<VaultSecret, VaultKeyMismatch | VaultTampered> {
  if (sealed.masterKeyId !== masterKey.id) return err({ kind: "VaultKeyMismatch" });
  const dataKey = decrypt(
    keyBytes(masterKey),
    sealed.wrappedKeyIv,
    sealed.wrappedKey,
    sealed.wrappedKeyTag,
    associatedData(candidateId, sealed.tenantKey, "key", domain),
  );
  if (dataKey === null) return err({ kind: "VaultTampered" });
  try {
    const plaintext = decrypt(
      dataKey,
      sealed.iv,
      sealed.ciphertext,
      sealed.tag,
      associatedData(candidateId, sealed.tenantKey, "secret", domain),
    );
    if (plaintext === null) return err({ kind: "VaultTampered" });
    const secret = new VaultSecret(plaintext.toString("utf8"));
    plaintext.fill(0);
    return ok(secret);
  } finally {
    dataKey.fill(0);
  }
}

// The Apply Gateway's way to use a tenant password. The database checks the vault isn't locked
// and the decision is a live approval (refusing rejected, undone or not-yet-effective ones),
// records the access, then this decrypts. The caller still runs verifyApproval for the action
// it serves first, which also checks the decision covers that exact content (ADR-0002).
export async function useTenantPassword(
  ports: OpenPorts,
  masterKey: MasterKey,
  input: OpenInput,
): Promise<Result<VaultSecret, OpenError>> {
  const sealed = await ports.openSealedSecret(input);
  if (!sealed.ok) return sealed;
  return openSecret(masterKey, input.candidateId, sealed.value);
}

export type AccountOpenPorts = {
  openAccountSecret: (
    input: AccountOpenInput,
  ) => Promise<
    Result<
      SealedVersion,
      InvalidVaultInput | NotApproved | VaultLocked | SecretNotFound | ClaimNotLive | NotThisAccount
    >
  >;
};

// An account step's way to sign in with a tenant's password (NS-322 slice 3c, ADR-0039 item 3).
// The database binds it to the run itself: the run's claim must be live, its decision a live
// approval, and the package that decision approved must name this tenant for the claim's own
// application. No decision id is taken from the caller. The access is recorded before this
// decrypts.
export async function useAccountPassword(
  ports: AccountOpenPorts,
  masterKey: MasterKey,
  input: AccountOpenInput,
): Promise<Result<VaultSecret, OpenError | ClaimNotLive | NotThisAccount>> {
  const sealed = await ports.openAccountSecret(input);
  if (!sealed.ok) return sealed;
  return openSecret(masterKey, input.candidateId, sealed.value);
}
