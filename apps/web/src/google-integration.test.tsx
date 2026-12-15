import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GoogleState } from "./google-connect";
import { GoogleIntegration, googleAccessLabel } from "./google-integration";

const connected: GoogleState = { canConnect: true, status: "connected", connectedAt: null };
describe("Google access beside daily work", () => {
  it("keeps read permission distinct from missing write permission", () => {
    const html = renderToStaticMarkup(
      <GoogleIntegration
        state={connected}
        writes={{ ...connected, status: "not_connected", waiting: { replies: 2, plans: 1 } }}
        health={null}
        context="all"
      />,
    );
    expect(html).toContain("Read job mail and interview invites: <strong>Allowed</strong>");
    expect(html).toContain(
      "Save approved replies to Gmail Drafts: <strong>Not allowed yet</strong>",
    );
    expect(html).toContain("Northstar’s calendar: <strong>Not allowed yet</strong>");
    expect(html).toContain("2 replies and 1 prep plan");
    expect(html).toContain("/settings/google#google-writes");
    expect(html).not.toContain("/connect");
    expect(html).toContain("Northstar never sends email");
  });
  it("reports unknown access and a paused write separately from allowed permission", () => {
    const html = renderToStaticMarkup(
      <GoogleIntegration
        state={null}
        writes={connected}
        health={{
          overall: "down",
          subsystems: [
            {
              kind: "switch",
              subsystem: "gmail_drafts",
              health: "down",
              reason: "paused",
              retryAt: null,
            },
          ],
        }}
        context="mail"
      />,
    );
    expect(html).toContain("Could not read access");
    expect(html).toContain("Saving drafts is paused");
    expect(html).toContain("Allowed access does not mean work is running");
    expect(html).toContain("Could not count approved work");
    expect(html).not.toContain("Add approved prep time to");
  });
  it("shows reconnect and setup needs instead of silently hiding failed access", () => {
    expect(googleAccessLabel({ ...connected, status: "broken" })).toBe("Reconnect needed");
    expect(googleAccessLabel({ ...connected, status: "not_connected", canConnect: false })).toBe(
      "Setup needed",
    );
    const html = renderToStaticMarkup(
      <GoogleIntegration state={connected} writes={null} health={null} context="calendar" />,
    );
    expect(html).toContain("Northstar’s calendar: <strong>Could not read access</strong>");
    expect(html).not.toContain("Save approved replies to Gmail Drafts:");
  });
});
