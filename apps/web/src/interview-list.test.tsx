import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Interviews } from "../app/interviews/interview-list";
import type { InterviewItem } from "./interviews";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const invite: InterviewItem = {
  detectionId: "a",
  applicationId: "b",
  format: "phone_screen",
  start: "2026-12-22T10:30:00Z",
  end: "2026-12-22T11:00:00Z",
  interviewerCount: 1,
  decision: null,
  jobTitle: "Editor",
  company: "Example Studio",
};

it("distinguishes confirmed and dismissed invites and only offers a brief for a confirmation", () => {
  const html = renderToStaticMarkup(
    <Interviews
      items={[
        invite,
        { ...invite, detectionId: "c", decision: "confirmed", fit: { score: 0, band: "skip" } },
        { ...invite, detectionId: "d", decision: "dismissed" },
      ]}
    />,
  );
  expect(html).toContain("Not verified");
  expect(html).not.toContain("Not scored yet");
  expect(html).toContain("Fit 0 out of 100");
  expect(html).toMatch(/<button[^>]*class="primary"[^>]*>Confirm<\/button>/);
  expect(html).toMatch(/<button[^>]*class="secondary"[^>]*>Dismiss<\/button>/);
  expect(html).toContain(">Confirmed</h2>");
  expect(html).toContain(">Dismissed</h2>");
  expect(html.match(/<button[^>]*class="primary"[^>]*>Show the brief<\/button>/g)).toHaveLength(1);
});

it("omits empty queues and actions for a dismissed invite", () => {
  const html = renderToStaticMarkup(<Interviews items={[{ ...invite, decision: "dismissed" }]} />);
  expect(html).not.toMatch(/Waiting for you|Show the brief|>Confirmed<|>Confirm</);
  expect(html).toContain(">Dismissed</h2>");
});
