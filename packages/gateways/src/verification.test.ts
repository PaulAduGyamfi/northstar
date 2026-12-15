import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { listVerifications, offerVerification, verificationAction } from "./verification.js";

it("acknowledges a final click even when that click closes the challenge", async () => {
  const candidate = randomUUID();
  const close = await offerVerification(
    candidate,
    { applicationId: randomUUID(), kind: "captcha", expiresAt: Date.now() + 10000 },
    async () => ({
      image: "test",
      click: async () => {
        close();
        return true;
      },
    }),
  );
  try {
    const [entry] = await listVerifications(candidate);
    if (!entry) throw Error("No verification");
    const view = await verificationAction(candidate, entry.id, "session", { action: "view" });
    const tap = {
      action: "click" as const,
      ticket: (view as { ticket: string }).ticket,
      x: 0.4,
      y: 0.5,
    };
    expect(await verificationAction(candidate, entry.id, "session", tap)).toEqual({
      clicked: true,
    });
    expect(await verificationAction(candidate, entry.id, "session", tap)).toBeNull();
  } finally {
    close();
  }
});

it("returns a fresh session-bound view with a pick and never serves a closed snapshot", async () => {
  const candidate = randomUUID();
  let captures = 0;
  let clicks = 0;
  const close = await offerVerification(
    candidate,
    { applicationId: randomUUID(), kind: "captcha", expiresAt: Date.now() + 10000 },
    async () => {
      if (++captures === 3) close();
      const fresh = {
        image: String(captures),
        click: async () => {
          clicks++;
          return true;
        },
      };
      return captures === 1 ? { image: "earlier", click: async () => fresh } : fresh;
    },
  );
  try {
    const [entry] = await listVerifications(candidate);
    if (!entry) throw Error("No verification");
    const view = await verificationAction(candidate, entry.id, "owner", { action: "view" });
    const pick = (ticket: string, session = "owner") =>
      verificationAction(candidate, entry.id, session, {
        action: "click",
        ticket,
        x: 0.5,
        y: 0.5,
        refresh: true,
      });
    const first = (view as { ticket: string }).ticket;
    const stale = await pick(first);
    expect(stale).toMatchObject({
      clicked: false,
      changed: true,
      next: { ticket: expect.any(String), image: "1" },
    });
    expect(clicks).toBe(0);
    const result = await pick((stale as { next: { ticket: string } }).next.ticket);
    expect(result).toMatchObject({
      clicked: true,
      next: { ticket: expect.any(String), image: "2" },
    });
    const second = (result as { next: { ticket: string } }).next.ticket;
    expect(await pick(first)).toBeNull();
    expect(await pick(second, "other")).toBeNull();
    expect(await pick(second)).toEqual({ clicked: true });
    expect(clicks).toBe(2);
  } finally {
    close();
  }
});
