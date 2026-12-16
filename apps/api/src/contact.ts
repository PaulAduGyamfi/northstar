import type { ContactRefusal } from "@northstar/db";
import type { ContactDetails } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Your contact details" on Settings (NS-298 slice 1, APPLY-001): Paul's name, email and phone,
// typed into each application form's standard fields. Session only, and a change is always his:
// nothing in the body says who made it. The values are checked by `setContact` itself (the
// package's `ContactDetails` schema plus what the database CHECKs), the same path as
// `profile contact set`, so the page can store nothing the CLI would refuse. bin.ts wires
// packages/db, tests fake it. The details are Paul's data: never in a log, span or error.

export type ContactPorts = {
  suggest?: () => Promise<Partial<ContactDetails> | undefined>;
  read: () => Promise<ContactDetails | null>;
  save: (
    contact: ContactDetails,
  ) => Promise<{ ok: true; value: { saved: boolean } } | { ok: false; error: ContactRefusal }>;
};

const Details = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
});

// The input is only shaped here, with generous limits: `setContact` decides what is valid and
// names the fields it refuses, so the page can say which to fix.
const Input = z.object({
  firstName: z.string().max(1000),
  lastName: z.string().max(1000),
  email: z.string().max(1000),
  phone: z.string().max(1000).nullable(),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function contactEndpoints(ports: ContactPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/contact",
    auth: "session",
    input: z.object({}),
    output: z.object({ contact: Details.nullable(), suggestion: Details.partial().optional() }),
    handler: async () => {
      try {
        const contact = await ports.read();
        // A missing or unreadable original never blocks manual entry.
        const suggestion =
          contact === null ? await ports.suggest?.().catch(() => undefined) : undefined;
        return {
          ok: true,
          body: {
            contact,
            ...(suggestion && Object.keys(suggestion).length ? { suggestion } : {}),
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/settings/contact",
    auth: "session",
    input: Input,
    output: z.object({ saved: z.boolean() }),
    handler: async (input) => {
      let result: Awaited<ReturnType<ContactPorts["save"]>>;
      try {
        result = await ports.save(input);
      } catch {
        return unavailable;
      }
      // The refused fields by name only (`invalid:email,phone`), never a value.
      if (!result.ok)
        return { ok: false, status: 400, error: `invalid:${result.error.fields.join(",")}` };
      return { ok: true, body: { saved: result.value.saved } };
    },
  });

  return [read, save];
}
