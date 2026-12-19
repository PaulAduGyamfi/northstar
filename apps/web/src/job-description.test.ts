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

describe("reading an employer posting", () => {
  it("recognizes smart quotes and compact lists without changing the employer's words", () => {
    expect(
      parseJobDescription([
        "About the job",
        "We coordinate care for three clinics.",
        "What you&amp;rsquo;ll do",
        "•Schedule appointments •Arrange interpreters",
        "Education and experience",
        "•CPR certification",
        "Pay: $28–$35 per hour",
      ]),
    ).toEqual([
      { kind: "paragraph", segments: [{ text: "We coordinate care for three clinics." }] },
      { kind: "heading", text: "What you’ll do" },
      {
        kind: "bullets",
        items: [[{ text: "Schedule appointments" }], [{ text: "Arrange interpreters" }]],
      },
      { kind: "heading", text: "Education and experience" },
      { kind: "bullets", items: [[{ text: "CPR certification" }]] },
      {
        kind: "paragraph",
        segments: [{ text: "Pay: ", strong: true }, { text: "$28–$35 per hour" }],
      },
    ]);
  });

  it("separates section titles from text on the same line, leaving facts and times intact", () => {
    expect(
      parseJobDescription([
        "Responsibilities: Plan events. Qualifications: 2+ years in hospitality.",
        "Hours: 9:00 AM – 5:00 PM",
        "Benefits: •Paid leave",
      ]),
    ).toEqual([
      { kind: "heading", text: "Responsibilities" },
      { kind: "paragraph", segments: [{ text: "Plan events." }] },
      { kind: "heading", text: "Qualifications" },
      { kind: "paragraph", segments: [{ text: "2+ years in hospitality." }] },
      {
        kind: "paragraph",
        segments: [{ text: "Hours: ", strong: true }, { text: "9:00 AM – 5:00 PM" }],
      },
      { kind: "heading", text: "Benefits" },
      { kind: "bullets", items: [[{ text: "Paid leave" }]] },
    ]);
  });

  it("keeps a numbered label with its item even when the label looks like a heading", () => {
    expect(parseJobDescription(["1. Responsibilities: Plan events."])).toEqual([
      {
        kind: "numbered",
        items: [[{ text: "Responsibilities: ", strong: true }, { text: "Plan events." }]],
      },
    ]);
  });

  it("keeps the original numbers when a list resumes after a note", () => {
    const blocks = parseJobDescription([
      "1. Apply",
      "We respond within a week.",
      "2. Meet us",
      "3. Tour",
    ]);
    expect(blocks.at(-1)).toEqual({
      kind: "numbered",
      start: 2,
      items: [[{ text: "Meet us" }], [{ text: "Tour" }]],
    });
  });
});
