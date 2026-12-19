import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoogleAccess } from "../app/inbox/google-access";
import type { GoogleState } from "./google-connect";
import { GoogleIntegration, googleAccessLabel } from "./google-integration";

const connected: GoogleState = { canConnect: true, status: "connected", connectedAt: null };
const writes: GoogleState = { ...connected, waiting: { replies: 0, plans: 0 } };
const healthy = { overall: "healthy" as const, subsystems: [] };

describe("access details on Inbox and Interviews", () => {
  it.each(["mail", "calendar"] as const)(
    "keeps both access links in one disclosure on %s",
    (context) => {
      const html = renderToStaticMarkup(
        <GoogleAccess state={connected} writes={writes} health={healthy} context={context} />,
      );
      expect(html).toContain("<details");
      expect(html).toContain("<summary>");
      expect(html).toContain(context === "mail" ? "Gmail connected" : "Calendar connected");
      expect(html).toContain("/settings/google#google-reads");
      expect(html).toContain("/settings/google#google-writes");
    },
  );

  it("leaves missing permissions, unreadable counts and paused saves in view", () => {
    const defaults = { state: connected, writes, health: healthy };
    for (const props of [
      { ...defaults, state: null },
      { ...defaults, writes: { ...writes, status: "broken" as const } },
      { ...defaults, writes: connected },
      { ...defaults, health: null },
      { ...defaults, health: { ...healthy, overall: "degraded" as const } },
      {
        ...defaults,
        health: {
          ...healthy,
          subsystems: [
            {
              kind: "switch" as const,
              subsystem: "google_writes",
              health: "down" as const,
              reason: "paused",
              retryAt: null,
            },
          ],
        },
      },
    ]) {
      const html = renderToStaticMarkup(<GoogleAccess {...props} context="mail" />);
      expect(html).not.toContain("<details");
      expect(html).toContain("Google access");
      expect(html).not.toContain("Gmail connected");
    }
  });
});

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
