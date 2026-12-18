import { describe, expect, it } from "vitest";
import { createNotifyActivities, type NotifyPorts } from "./notify.js";

// The notifyHandoffs activity's failure as Temporal keeps it (NS-536): no database, network or
// Temporal.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";

describe("the notifyHandoffs activity", () => {
  it("fails a pass by the error's class only, still retryable", async () => {
    // Pushes are on (`send` is set), and the first read the pass makes throws a database error
    // whose message quotes a parameter. No other port is reached.
    const ports = {
      send: async () => "sent",
      stale: async () => {
        throw new Error("duplicate key (email)=(jane@example.com)");
      },
    } as unknown as NotifyPorts;
    await expect(
      createNotifyActivities(ports).notifyHandoffs({ candidateId: CANDIDATE }),
    ).rejects.toMatchObject({ message: "Error", type: "StepError", nonRetryable: false });
  });
});
