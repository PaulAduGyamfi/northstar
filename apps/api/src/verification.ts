import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

const id = z.string().uuid();
const coordinate = z.number().min(0).lt(1);
const pending = z.array(
  z.object({
    id,
    kind: z.enum(["captcha", "code"]),
    applicationId: id,
    expiresAt: z.number().int(),
    site: z.enum(["Ashby", "Lever"]).optional(),
  }),
);
const picture = z.object({
  ticket: id,
  image: z
    .string()
    .max(1500000)
    .regex(/^[a-zA-Z0-9+/]+=*$/),
});
const result = z.union([
  z.object({
    ticket: id,
    kind: z.literal("code"),
    digits: z.number().int().min(4).max(8).optional(),
  }),
  z.object({ entered: z.boolean() }),
  picture,
  z.object({ clicked: z.boolean(), changed: z.literal(true).optional(), next: picture.optional() }),
]);
const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

const command = z.discriminatedUnion("action", [
  z.object({ id, action: z.literal("view") }).strict(),
  z
    .object({
      id,
      action: z.literal("code"),
      ticket: id,
      code: z.string().regex(/^[0-9]{4,8}$/),
    })
    .strict(),
  z
    .object({
      id,
      action: z.literal("click"),
      ticket: id,
      x: coordinate,
      y: coordinate,
      refresh: z.literal(true).optional(),
    })
    .strict(),
]);
export function verificationEndpoints(ports: {
  list: () => Promise<unknown>;
  act: (session: string, input: z.infer<typeof command>) => Promise<unknown>;
}): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/verification",
      auth: "session",
      input: z.object({}),
      output: z.object({ pending }),
      handler: async () => {
        try {
          return {
            ok: true,
            body: { pending: pending.parse(await ports.list()) },
          };
        } catch {
          return unavailable;
        }
      },
    }),
    endpoint({
      method: "POST",
      path: "/verification",
      auth: "session",
      input: command,
      output: result,
      handler: async (input, { session }) => {
        if (!session) return { ok: false, status: 401, error: "unauthorized" };
        try {
          const response = result.safeParse(await ports.act(session, input));
          if (!response.success) return { ok: false, status: 409, error: "stale" };
          return { ok: true, body: response.data };
        } catch {
          return unavailable;
        }
      },
    }),
  ];
}
