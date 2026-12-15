import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApproveButton } from "../app/approvals/approve/approve-button";
import type { QueueItem } from "./approvals";
import {
  approvalStatus,
  approveButtonLabel,
  approveErrorWords,
  NOT_WAITING,
  waitingApplication,
} from "./approve-one";

// The approve page an application's notification opens (NS-325). Invented jobs only.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const item = (over: Partial<QueueItem> = {}): QueueItem => ({
  requestId: ID,
  kind: "application_package",
  subject: "s",
  requestedAt: "2026-12-03T10:00:00Z",
  edited: false,
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  ...over,
});

describe("waitingApplication", () => {
  it("finds the named request only while it waits as an application", () => {
    expect([
      waitingApplication([item()], ID)?.requestId,
      waitingApplication([item({ kind: "email_reply" })], ID),
      waitingApplication([item()], "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01"),
    ]).toEqual([ID, null, null]);
  });
});

describe("approveButtonLabel", () => {
  it("names the job on the button, or says this application when it isn't known", () => {
    expect([
      approveButtonLabel(item()),
      approveButtonLabel(item({ jobTitle: null, company: null })),
    ]).toEqual(["Approve Backend Engineer at Example Corp", "Approve this application"]);
  });
});

describe("approveErrorWords", () => {
  it("says what happened for each refusal, and never claims anything was approved", () => {
    expect([
      approveErrorWords(401, "unauthorized"),
      approveErrorWords(409, "already_decided"),
      approveErrorWords(404, "not_pending"),
      approveErrorWords(503, "unavailable"),
    ]).toEqual([
      "You've been signed out. Sign in again, then approve.",
      "This application was already decided.",
      NOT_WAITING,
      "That didn't go through. Nothing was approved. Try again.",
    ]);
  });

  it("sends an application for a site's own form to Review, where the site is named", () => {
    expect(approveErrorWords(409, "approve_in_queue")).toBe(
      "Approve this one in Review. There you can see where it goes and read its answers first.",
    );
  });
});

describe("ApproveButton", () => {
  it("stops offering undo at the deadline without claiming the application was sent", () => {
    expect(approvalStatus(1)).toContain("still undo");
    expect(approvalStatus(0)).toBe(
      "Approved. The undo time has ended. Check Applications for the latest status.",
    );
  });
  it("shows one button naming the job", () => {
    const html = renderToStaticMarkup(
      <ApproveButton requestId={ID} label="Approve Backend Engineer at Example Corp" />,
    );
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html.includes(">Approve Backend Engineer at Example Corp</button>")).toBe(true);
  });

  // Rendering runs no click handler, so this pins the code instead: the only call that approves
  // is inside approve(), which only the button's onClick runs; no effect posts anything.
  it("posts the approval only from the button's press, never from an effect", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../app/approvals/approve/approve-button.tsx"),
      "utf8",
    );
    const approveFn = source.slice(source.indexOf("async function approve()"));
    const effects = source.slice(
      source.indexOf("useEffect("),
      source.indexOf("async function post("),
    );
    expect([
      source.split('"/api/approvals/approve"').length - 1,
      approveFn.includes('"/api/approvals/approve"'),
      effects.includes("post("),
      source.includes("onClick={() => void approve()}"),
    ]).toEqual([1, true, false, true]);
  });
});

describe("PasskeyFirst", () => {
  it("offers only the passkey sign-in and another way to sign in, approving nothing", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../app/approvals/approve/passkey-first.tsx"),
      "utf8",
    );
    expect([source.includes("signInWithPasskey"), source.includes("/api/approvals")]).toEqual([
      true,
      false,
    ]);
  });
});
