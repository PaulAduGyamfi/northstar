import { describe, expect, it } from "vitest";
import { parseInlineSegments, parseJobDescription } from "./job-description";

describe("parseJobDescription", () => {
  it("groups headings, paragraphs, bullets and numbered steps cleanly", () => {
    const blocks = parseJobDescription([
      "## About the Role",
      "We build developer tools &amp; cloud services.",
      "What you'll do:",
      "- Ship **reliable** APIs",
      "- Mentor teammates",
      "Interview Process",
      "1. Recruiter chat",
      "2. Technical deep dive",
      "---",
      "<script>alert(1)</script>",
    ]);
    expect(blocks).toEqual([
      { kind: "heading", text: "About the Role" },
      { kind: "paragraph", segments: [{ text: "We build developer tools & cloud services." }] },
      { kind: "heading", text: "What you'll do" },
      {
        kind: "bullets",
        items: [
          [{ text: "Ship " }, { text: "reliable", strong: true }, { text: " APIs" }],
          [{ text: "Mentor teammates" }],
        ],
      },
      { kind: "heading", text: "Interview Process" },
      {
        kind: "numbered",
        items: [[{ text: "Recruiter chat" }], [{ text: "Technical deep dive" }]],
      },
      { kind: "paragraph", segments: [{ text: "<script>alert(1)</script>" }] },
    ]);
  });

  it("splits inline bullet runs and decodes double-escaped HTML entities safely", () => {
    const blocks = parseJobDescription([
      "Benefits: • Medical &amp;amp; dental • 401k match • Remote stipend",
      "**Requirements**",
      "Location: Remote (US)",
    ]);
    expect(blocks).toEqual([
      { kind: "heading", text: "Benefits" },
      {
        kind: "bullets",
        items: [
          [{ text: "Medical & dental" }],
          [{ text: "401k match" }],
          [{ text: "Remote stipend" }],
        ],
      },
      { kind: "heading", text: "Requirements" },
      {
        kind: "paragraph",
        segments: [{ text: "Location: ", strong: true }, { text: "Remote (US)" }],
      },
    ]);
  });

  it("leaves plain sentences and unmatched asterisks alone", () => {
    expect(parseInlineSegments("Build *great* tools for teams.")).toEqual([
      { text: "Build *great* tools for teams." },
    ]);
  });
});
