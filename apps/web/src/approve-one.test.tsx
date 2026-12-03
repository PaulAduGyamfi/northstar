import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApproveButton } from "../app/approvals/approve/approve-button";
import type { QueueItem } from "./approvals";
import {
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
});

describe("ApproveButton", () => {
  it("shows one button naming the job and approves nothing until it is pressed", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const html = renderToStaticMarkup(
      <ApproveButton requestId={ID} label="Approve Backend Engineer at Example Corp" />,
    );
    expect([
      html.includes(">Approve Backend Engineer at Example Corp</button>"),
      fetchSpy.mock.calls.length,
    ]).toEqual([true, 0]);
    fetchSpy.mockRestore();
  });
});
