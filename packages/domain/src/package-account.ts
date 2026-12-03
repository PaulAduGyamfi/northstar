import { z } from "zod";

// The account part of a package for a site behind an account wall (ADR-0039 item 1, NS-322
// slice 2b). It is in the package's hashed content, so Paul's one approval covers the account
// step and the application. The password is never part of it.
//
// The producer proposes it; the Gate checks every part against the stored tenant
// (`deriveAccount`, packages/db) and decides `create` or `sign_in` itself from the tenant's status.

// The vault's and the registry's tenant key shape (`workday:acme`). A copy of packages/db's
// TENANT_KEY_PATTERN, held equal by a test there.
export const PACKAGE_TENANT_KEY_PATTERN = "^[a-z0-9]+:[a-z0-9]+([_.-][a-z0-9]+)*$";

export const ACCOUNT_MODES = ["create", "sign_in"] as const;
export type AccountMode = (typeof ACCOUNT_MODES)[number];

export const PackageAccount = z
  .object({
    tenantKey: z.string().max(200).regex(new RegExp(PACKAGE_TENANT_KEY_PATTERN)),
    // Whether the run may create an account: decided by the Gate, from the stored status.
    mode: z.enum(ACCOUNT_MODES),
    // The account's address: the registry's, which is the tenant's own tagged address.
    email: z
      .string()
      .max(320)
      .regex(/^[^\s@]+@[^\s@]+$/),
    // Under the `ask_per_tenant` consent policy, the SHA-256 (hex) of the notice Paul accepts by
    // approving (ADR-0039 item 5); null otherwise.
    noticeSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  })
  .strict();
export type PackageAccount = z.infer<typeof PackageAccount>;
