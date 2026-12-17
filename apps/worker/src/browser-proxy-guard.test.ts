import { chromium } from "playwright-core";
import { expect, it } from "vitest";

// The shared guard (packages/gateways/test/browser-proxy-guard.ts, NS-491) runs before this
// app's tests and wraps the playwright-core they import: a dropped setup file or a second copy
// of playwright-core would leave launches unguarded, and this test fails then.
it("refuses a browser launch with no proxy before any browser starts", async () => {
  await expect(chromium.launch({ executablePath: "/nonexistent/chromium" })).rejects.toThrow(
    "chromium.launch in a test needs a dead loopback proxy (no proxy option), so nothing reaches the network",
  );
});
