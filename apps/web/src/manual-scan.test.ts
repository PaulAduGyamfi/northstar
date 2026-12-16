import { expect, it } from "vitest";
import { alertPageChanged, ManualStatus, scanUpdate } from "./manual-scan";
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

it("offers saved listings from the radar while Gmail is still checking messages", () => {
  const running = { state: "running", checked: 2, total: 399 } as const;
  expect(scanMessage("running", null, "UTC", running).link).toBeUndefined();
  const first = scanMessage("running", null, "UTC", { ...running, listings: 1 });
  expect(first.detail).toContain("2 of 399");
  expect(first.link).toEqual({ href: "/jobs#matched-jobs", label: "View 1 listing" });
  expect(scanMessage("running", null, "UTC", { ...running, listings: 8 }).link?.label).toBe(
    "View 8 listings",
  );
});

it("refreshes only on progress, changed results or Gmail finishing ahead of the board poll", () => {
  const first = { state: "running", checked: 2, total: 399, listings: 3 } as const;
  expect(alertPageChanged(undefined, { state: "running" })).toBe(false);
  expect(alertPageChanged(undefined, first)).toBe(true);
  expect(alertPageChanged(first, { ...first })).toBe(false);
  expect(alertPageChanged(first, { ...first, listings: 4 })).toBe(true);
  expect(alertPageChanged(first, { ...first, checked: 3 })).toBe(true);
  expect(alertPageChanged(first, { state: "running", checked: 3, total: 399 })).toBe(true);
  expect(alertPageChanged(first, { state: "done" })).toBe(true);
  expect(alertPageChanged(first, { state: "failed" })).toBe(true);
  expect(alertPageChanged({ state: "done" }, { state: "done" })).toBe(false);
});

it("keeps a live result link during a missed count but resets on a new pass or a true zero", () => {
  const previous = { state: "running", checked: 2, total: 399, listings: 3 } as const;
  const status = {
    state: "running",
    linkedin: { state: "running", checked: 3, total: 399 },
  } as const;
  expect(scanUpdate(true, status, previous).linkedin?.listings).toBe(3);
  expect(scanUpdate(false, status, previous).linkedin?.listings).toBeUndefined();
  expect(
    scanUpdate(true, { ...status, linkedin: { ...status.linkedin, checked: 0 } }, previous).linkedin
      ?.listings,
  ).toBeUndefined();
  expect(
    scanUpdate(true, { ...status, linkedin: { ...status.linkedin, listings: 0 } }, previous)
      .linkedin?.listings,
  ).toBe(0);
});

it("only offers usable destinations and refreshes as Chrome resolves older alerts after mail", () => {
  const links = { state: "checking", checked: 0, found: 0, ready: 0, pending: 12 } as const;
  const status = { state: "running", linkedin: complete, links };
  const before = scanUpdate(true, ManualStatus.parse(status));
  const empty = scanMessage(before.phase, null, "UTC", before.linkedin);
  expect(empty.headline).toBe("Checking LinkedIn jobs");
  expect(empty.link).toBeUndefined();
  expect(empty.detail).not.toMatch(/12 listings/);
  const after = scanUpdate(
    true,
    ManualStatus.parse({
      ...status,
      links: { ...links, found: 1, checked: 1, ready: 1, pending: 11 },
    }),
  );
  const message = scanMessage(after.phase, null, "UTC", after.linkedin);
  expect(message.link?.label).toBe("View 1 listing");
  expect(message.detail).toContain("1 job checked · 1 company link found");
  if (!after.linkedin) throw new Error("missing progress");
  expect(alertPageChanged(before.linkedin, after.linkedin)).toBe(true);
  expect(alertPageChanged(after.linkedin, after.linkedin)).toBe(false);
});

it("explains an interrupted link check and keeps Gmail recovery accessible", () => {
  const links = { state: "unavailable", checked: 0, found: 0, ready: 0, pending: 4 };
  const message = (state: string, linkedin: object = complete) => {
    const result = scanUpdate(
      true,
      ManualStatus.parse({ state: "done", linkedin, links: { ...links, state } }),
    );
    return scanMessage(result.phase, null, "UTC", result.linkedin);
  };
  expect(message("unavailable").detail).toContain("extension");
  expect(message("unavailable").detail).toContain("4 postings need a link or job details");
  expect(message("unavailable").link).toBeUndefined();
  expect(message("stopped").detail).toContain("stopped");
  expect(message("paused", { state: "reconnect" }).link?.href).toBe("/settings/google");
  expect(message("checking", { state: "done", total: 0, listings: 0 }).detail).not.toContain(
    "No LinkedIn",
  );
});

it("refreshes a linked posting when its details arrive after Gmail, even if no new URL was found", () => {
  const scan = (enriched: number) =>
    ManualStatus.parse({
      state: "running",
      linkedin: complete,
      links: { state: "checking", checked: 1, found: 1, ready: 1, pending: 0, enriched },
    });
  const first = scanUpdate(true, scan(0)).linkedin;
  const next = scanUpdate(true, scan(1)).linkedin;
  if (!first || !next) throw new Error("missing scan progress");
  expect(alertPageChanged(first, next)).toBe(true);
  expect(alertPageChanged(next, next)).toBe(false);
  expect(scanMessage("running", null, "UTC", next).detail).toContain("Details added for 1 job");
  expect(() => scan(-1)).toThrow();
});

it("avoids reloading Jobs for every checked email while the visible results stay the same", () => {
  const scan = {
    state: "running",
    checked: 3,
    total: 399,
    listings: 1,
    links: { state: "checking", checked: 1, found: 1, ready: 1 },
  } as const;
  expect(alertPageChanged(scan, { ...scan, checked: 23 })).toBe(false);
  expect(
    alertPageChanged(scan, { ...scan, checked: 23, links: { ...scan.links, enriched: 1 } }),
  ).toBe(true);
  expect(alertPageChanged(scan, { ...scan, state: "done" })).toBe(true);
});
