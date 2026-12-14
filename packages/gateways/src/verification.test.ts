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
