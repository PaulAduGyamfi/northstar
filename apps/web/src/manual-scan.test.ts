import { expect, it } from "vitest";
import { ManualStatus, scanUpdate } from "./manual-scan";
import { scanMessage } from "./scanning";

const complete = { state: "done", checked: 31, total: 31, listings: 12 };

it("shows Gmail progress during the scan and refreshes Jobs once on every finish", () => {
  const progress = scanUpdate(
    false,
    ManualStatus.parse({
      state: "running",
      linkedin: { state: "running", checked: 5, total: 31 },
    }),
  );
  expect(progress.finished).toBe(false);
  expect(scanMessage(progress.phase, null, "UTC", progress.linkedin)).toMatchObject({
    running: true,
    detail: expect.stringContaining("5 of 31"),
  });
  for (const state of ["done", "nothing_due", "busy", "failed"]) {
    const response = ManualStatus.parse({ state, linkedin: complete });
    const result = scanUpdate(true, response);
    expect(result.finished).toBe(true);
    const message = scanMessage(result.phase, null, "UTC", result.linkedin);
    expect(message.detail).toContain("31");
    expect(message.detail).toContain("12 listings");
    expect(message.detail).toContain("30 days");
    expect(message.headline).toMatch(/board/i);
    expect(scanUpdate(false, response)).toMatchObject({
      phase: "idle",
      finished: false,
      linkedin: undefined,
    });
  }
});

it("reports skipped or failed Gmail checks independently of a successful board check", () => {
  for (const state of ["setup", "connect", "reconnect", "reads_paused", "feeds_paused", "failed"]) {
    const { linkedin } = ManualStatus.parse({ state: "done", linkedin: { state } });
    const message = scanMessage("done", null, "UTC", linkedin);
    expect(message.headline).toMatch(/board/i);
    expect(message.detail).toMatch(/Gmail|Google|paused/);
    expect(message.detail).not.toContain("0 listings");
    expect(message.link?.href).toMatch(/^\/(settings\/google|health)/);
  }
});

it("distinguishes an empty mailbox search from alerts that yield no listings", () => {
  const empty = scanMessage("done", null, "UTC", { state: "done", total: 0, listings: 0 });
  const noListings = scanMessage("done", null, "UTC", { state: "done", total: 5, listings: 0 });
  expect(empty.detail).toContain("No LinkedIn");
  expect(noListings.detail).toContain("5");
  expect(noListings.detail).toContain("0 listings");
  expect(ManualStatus.safeParse({ state: "done" }).success).toBe(true);
});
