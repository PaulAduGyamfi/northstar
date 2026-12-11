import { describe, expect, it } from "vitest";
import {
  connectWords,
  disconnectWords,
  googleView,
  resultLine,
  WRITE_CONNECT_BUTTON,
  writeDisconnectWords,
  writeResultLine,
  writeView,
} from "./google-connect";

// Settings → "Gmail and Calendar" (NS-320 slice 2): the page's words.

const NOW = new Date("2026-12-03T15:00:00Z");

describe("googleView (NS-320)", () => {
  it("offers one Connect button while nothing is connected", () => {
    const v = googleView({ canConnect: true, status: "not_connected", connectedAt: null }, NOW);
    expect([v.button, v.canDisconnect]).toEqual(["Connect Gmail and Calendar", false]);
  });

  it("says when it was connected, in words, and offers only Disconnect", () => {
    const v = googleView(
      { canConnect: true, status: "connected", connectedAt: "2026-12-03T09:00:00Z" },
      NOW,
    );
    expect([v.lines[0], v.button, v.canDisconnect]).toEqual(["Connected today.", null, true]);
  });

  it("asks Paul to connect again when Google stopped the sign-in", () => {
    const v = googleView(
      { canConnect: true, status: "broken", connectedAt: "2026-11-20T09:00:00Z" },
      NOW,
    );
    expect([v.lines[0], v.button, v.canDisconnect]).toEqual([
      "Google stopped letting Northstar read Gmail and Calendar.",
      "Reconnect Gmail and Calendar",
      true,
    ]);
  });

  it("offers no Connect button while it isn't set up", () => {
    const v = googleView({ canConnect: false, status: "not_connected", connectedAt: null }, NOW);
    expect(v.button).toBe(null);
  });
});

describe("resultLine (NS-320)", () => {
  it("words each result Google's return can carry", () => {
    expect(
      [
        "connected",
        "declined",
        "expired",
        "wrong_scopes",
        "try_again",
        "unavailable",
        "not_set_up",
        "check_setup",
        "failed",
      ].map((r) => resultLine(r)?.ok),
    ).toEqual([true, false, false, false, false, false, false, false, false]);
  });

  it("shows nothing for an unknown or missing code, never the code itself", () => {
    expect([resultLine("<script>"), resultLine("toString"), resultLine(undefined)]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("disconnectWords and connectWords (NS-320)", () => {
  it("tells Paul to remove Northstar at Google when Google didn't confirm", () => {
    expect(disconnectWords(200, "revoke_failed")).toBe(
      "Northstar's copy is gone, but Google didn't confirm. Remove Northstar in your Google account.",
    );
  });

  it("says it isn't set up yet, and to sign in again", () => {
    expect([connectWords(503), connectWords(401), disconnectWords(503, undefined)]).toEqual([
      "This isn't set up yet, so nothing changed.",
      "Sign in again, then try once more.",
      "This isn't set up yet, so nothing changed.",
    ]);
  });

  it("tells Paul to remove the old sign-in at Google before connecting again", () => {
    expect(connectWords(409)).toBe(
      "Your old sign-in is gone here, but Google didn't confirm. Remove Northstar in your Google account, then connect again.",
    );
  });
});

describe("writeView (NS-415)", () => {
  it("offers one button to allow drafts and prep time, and says it never sends", () => {
    const v = writeView({ canConnect: true, status: "not_connected", connectedAt: null }, NOW);
    expect([v.button, v.canDisconnect, v.lines[2]]).toEqual([
      WRITE_CONNECT_BUTTON,
      false,
      "It never sends an email. You send each draft yourself.",
    ]);
  });

  it("says when it was allowed and that Paul sends each draft himself", () => {
    const v = writeView(
      { canConnect: true, status: "connected", connectedAt: "2026-12-03T09:00:00Z" },
      NOW,
    );
    expect([v.lines, v.button, v.canDisconnect]).toEqual([
      [
        "Allowed today.",
        "Replies you approve go to your Gmail drafts. You send each one yourself.",
        "Prep time you approve goes on Northstar's own calendar.",
      ],
      null,
      true,
    ]);
  });

  it("asks Paul to allow it again when Google stopped it", () => {
    const v = writeView(
      { canConnect: true, status: "broken", connectedAt: "2026-11-20T09:00:00Z" },
      NOW,
    );
    expect([v.lines[0], v.button, v.canDisconnect]).toEqual([
      "Google stopped letting Northstar add drafts and prep time.",
      "Allow it again",
      true,
    ]);
  });

  it("says what Paul approved that waits for it, while nothing can write it (NS-428)", () => {
    const waiting = (replies: number, plans: number) =>
      writeView(
        {
          canConnect: true,
          status: "not_connected",
          connectedAt: null,
          waiting: { replies, plans },
        },
        NOW,
      ).lines[3];
    expect([waiting(2, 1), waiting(1, 0), waiting(0, 3), waiting(0, 0)]).toEqual([
      "You approved 2 replies and 1 prep plan. They wait here until you allow this.",
      "You approved 1 reply. It waits here until you allow this.",
      "You approved 3 prep plans. They wait here until you allow this.",
      undefined,
    ]);
  });

  it("says nothing about waiting writes once allowed, or when they couldn't be counted (NS-428)", () => {
    const connected = writeView(
      {
        canConnect: true,
        status: "connected",
        connectedAt: "2026-12-03T09:00:00Z",
        waiting: { replies: 2, plans: 0 },
      },
      NOW,
    );
    const unknown = writeView(
      { canConnect: true, status: "not_connected", connectedAt: null, waiting: null },
      NOW,
    );
    expect([connected.lines.length, unknown.lines.length]).toEqual([3, 3]);
  });

  it("offers no button while it isn't set up", () => {
    const v = writeView({ canConnect: false, status: "not_connected", connectedAt: null }, NOW);
    expect(v.button).toBe(null);
  });
});

describe("writeResultLine and writeDisconnectWords (NS-415)", () => {
  it("words success in the second card's own words and the rest like the first", () => {
    expect([
      writeResultLine("connected"),
      writeResultLine("expired"),
      writeResultLine("declined"),
      writeResultLine("x"),
    ]).toEqual([
      { line: "Allowed. Northstar can now add approved drafts and prep time.", ok: true },
      { line: "That sign-in ran out. Press the button to start again.", ok: false },
      resultLine("declined"),
      null,
    ]);
  });

  it("says nothing was allowed when nothing was connected", () => {
    expect([
      writeDisconnectWords(200, "not_connected"),
      writeDisconnectWords(200, "disconnected"),
    ]).toEqual(["Nothing was allowed.", disconnectWords(200, "disconnected")]);
  });
});
