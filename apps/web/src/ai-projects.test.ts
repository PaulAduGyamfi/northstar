import { describe, expect, it } from "vitest";
import {
  AiProjectsBody,
  addProjectWords,
  claudeProjectFromHash,
  PROJECT_STATUS_WORDS,
  PROVIDER_WORDS,
  projectProgressLine,
  syncProjectWords,
  updatedAgoLine,
} from "./ai-projects";

describe("Grow AI projects helpers", () => {
  it("formats relative updated times, read-only progress lines, and plain-word labels", () => {
    const now = new Date("2026-12-13T20:00:00Z");
    expect(updatedAgoLine("2026-12-13T19:59:30Z", now)).toBe("Updated just now");
    expect(updatedAgoLine("2026-12-13T19:45:00Z", now)).toBe("Updated 15 minutes ago");
    expect(updatedAgoLine("2026-12-13T17:00:00Z", now)).toBe("Updated 3 hours ago");
    expect(updatedAgoLine("2026-12-11T20:00:00Z", now)).toBe("Updated 2 days ago");

    expect(PROVIDER_WORDS.claude).toBe("Claude artifact");
    expect(PROJECT_STATUS_WORDS.done).toBe("Done");
    expect(addProjectWords(200, true)).toBe("Project synced.");
    expect(addProjectWords(200, false)).toBe(
      "Link saved. Open it in Chrome once to pull its live name and progress.",
    );
    expect(addProjectWords(400)).toBe("Paste a full https link first.");
    expect(addProjectWords(503)).toBe("Couldn't save that right now. Try again.");
    expect(syncProjectWords(200, true)).toBe("Synced.");
    expect(syncProjectWords(200, false)).toBe("Open the link in Chrome to pull its live progress.");
    expect(projectProgressLine({ completedItems: 6, totalItems: 12, percent: 50 })).toBe(
      "6 of 12 items · 50%",
    );
    expect(projectProgressLine({ completedItems: null, totalItems: null, percent: 25 })).toBe(
      "25% done",
    );
    expect(projectProgressLine({ completedItems: null, totalItems: null, percent: 0 })).toBe(
      "Waiting for first sync",
    );
  });

  it("validates the GET /growth/projects shape", () => {
    expect(AiProjectsBody.parse({ projects: [] })).toEqual({ projects: [] });
  });
});

it("prefills only a validated Claude id from the recovery link", () => {
  expect(claudeProjectFromHash("#track-claude=example-1")).toBe(
    "https://claude.ai/artifact/example-1",
  );
  for (const hash of [
    "#track-claude=../x",
    "#track-claude=https://example.com",
    "#track-claude=x?key=y",
    "#ai-projects",
  ])
    expect(claudeProjectFromHash(hash)).toBeNull();
});
