import {
  type CandidateId,
  POSTAL_ADDRESS_FIELDS,
  PostalAddress,
  type PostalAddressField,
} from "@northstar/domain";
import { desc, eq } from "drizzle-orm";
import { profileAddress } from "./address-schema.js";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// Paul's postal address (NS-391, Paul's decision 5 on #817): the only writer and reader of
// profile_address. Every field is Paul's data: never in an event, span or error.

export type AddressRefusal = {
  kind: "InvalidAddress";
  // Which fields failed, by name only: never their values.
  fields: PostalAddressField[];
};

// Only the seven fields: an extra key from a caller is ignored, never an empty refusal.
function check(input: PostalAddress): PostalAddress | AddressRefusal {
  const picked = Object.fromEntries(POSTAL_ADDRESS_FIELDS.map((f) => [f, input[f]]));
  const parsed = PostalAddress.safeParse(picked);
  if (parsed.success) return parsed.data;
  const fields = new Set<PostalAddressField>();
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if ((POSTAL_ADDRESS_FIELDS as readonly unknown[]).includes(field)) {
      fields.add(field as PostalAddressField);
    }
  }
  return { kind: "InvalidAddress", fields: [...fields].sort() };
}

const same = (a: PostalAddress, b: PostalAddress): boolean =>
  POSTAL_ADDRESS_FIELDS.every((f) => a[f] === b[f]);

// Paul's current postal address, or null before he sets one.
export async function readAddress(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<PostalAddress | null> {
  const [row] = await db
    .select({
      country: profileAddress.country,
      addressLine1: profileAddress.addressLine1,
      addressLine2: profileAddress.addressLine2,
      city: profileAddress.city,
      region: profileAddress.region,
      postalCode: profileAddress.postalCode,
      county: profileAddress.county,
    })
    .from(profileAddress)
    .where(eq(profileAddress.candidateId, candidateId))
    .orderBy(desc(profileAddress.position))
    .limit(1);
  return row ?? null;
}

// Stores Paul's postal address as the current one. What the current row already holds stores
// nothing.
export async function setAddress(
  db: Db,
  input: { candidateId: CandidateId; address: PostalAddress },
): Promise<{ ok: true; value: { saved: boolean } } | { ok: false; error: AddressRefusal }> {
  const checked = check(input.address);
  if ("kind" in checked) return { ok: false, error: checked };
  const address = checked;
  try {
    return await inSpan("profile.address_set", {}, (span) =>
      db.transaction(async (tx) => {
        const current = await readAddress(tx, input.candidateId);
        if (current !== null && same(current, address))
          return { ok: true, value: { saved: false } } as const;
        const [row] = await tx
          .insert(profileAddress)
          .values({ candidateId: input.candidateId, ...address })
          .returning({ id: profileAddress.id, createdAt: profileAddress.createdAt });
        if (!row) throw new Error("profile_address insert returned no row");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `profile_address:${row.id}`,
          type: "profile.address_set",
          actor: "user",
          // Fixed words only: never a place.
          reason: "You updated your postal address",
          payload: { addressId: row.id },
          idempotencyKey: `profile_address:${row.id}`,
          at: row.createdAt,
        });
        return { ok: true, value: { saved: true } } as const;
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters (the address).
    throw new Error("profile.address_set failed");
  }
}
