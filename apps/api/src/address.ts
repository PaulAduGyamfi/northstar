import type { AddressRefusal } from "@northstar/db";
import type { PostalAddress } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Your postal address" on Settings (NS-391, Paul's decision 5 on #817): the address some job
// sites' forms require (Oracle Recruiting Cloud's first section). Session only, and a change is
// always Paul's. The values are checked by `setAddress` itself (the domain's `PostalAddress`
// plus the database's CHECKs), which names the fields it refuses. bin.ts wires packages/db,
// tests fake it. The address is Paul's data: never in a log, span or error.

export type AddressPorts = {
  read: () => Promise<PostalAddress | null>;
  save: (
    address: PostalAddress,
  ) => Promise<{ ok: true; value: { saved: boolean } } | { ok: false; error: AddressRefusal }>;
};

const Address = z.object({
  country: z.string(),
  addressLine1: z.string(),
  addressLine2: z.string().nullable(),
  city: z.string(),
  region: z.string(),
  postalCode: z.string(),
  county: z.string().nullable(),
});

// Only shaped here, with generous limits: `setAddress` decides what is valid.
const line = z.string().max(1000);
const Input = z.object({
  country: line,
  addressLine1: line,
  addressLine2: line.nullable(),
  city: line,
  region: line,
  postalCode: line,
  county: line.nullable(),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function addressEndpoints(ports: AddressPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/address",
    auth: "session",
    input: z.object({}),
    output: z.object({ address: Address.nullable() }),
    handler: async () => {
      try {
        return { ok: true, body: { address: await ports.read() } };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/settings/address",
    auth: "session",
    input: Input,
    output: z.object({ saved: z.boolean() }),
    handler: async (input) => {
      let result: Awaited<ReturnType<AddressPorts["save"]>>;
      try {
        result = await ports.save(input);
      } catch {
        return unavailable;
      }
      // The refused fields by name only (`invalid:city,postalCode`), never a value.
      if (!result.ok)
        return { ok: false, status: 400, error: `invalid:${result.error.fields.join(",")}` };
      return { ok: true, body: { saved: result.value.saved } };
    },
  });

  return [read, save];
}
