import { describe, expect, it } from "vitest";
import {
  aiProjectFingerprint,
  aiProjectResultMessage,
  aiProjectSyncRequest,
  cleanProjectTitle,
  cleanProjectUrl,
  isAutoSyncAiProjectUrl,
  mergeAiProjectFrames,
  parseItemProgressText,
} from "./ai-project.js";

describe("AI project extension helpers", () => {
  it("normalizes Claude artifact URLs and recognizes auto-sync hosts", () => {
    expect(
      cleanProjectUrl("https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links"),
    ).toBe("https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ");
    expect(isAutoSyncAiProjectUrl("https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ")).toBe(true);
    expect(isAutoSyncAiProjectUrl("https://my-demo.claude.site/")).toBe(true);
    expect(isAutoSyncAiProjectUrl("https://example.com/project")).toBe(false);
    expect(cleanProjectUrl("http://claude.ai/artifact/123")).toBeNull();
  });

  it("merges top shell frame and inner artifact iframe into one clean snapshot", () => {
    expect(cleanProjectTitle("Claude")).toBeNull();
    expect(cleanProjectTitle("System Design Roadmap | Claude")).toBe("System Design Roadmap");

    const merged = mergeAiProjectFrames(
      "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
      [
        {
          isTop: true,
          title: "Claude",
          completedItems: null,
          totalItems: null,
          percent: null,
        },
        {
          isTop: false,
          title: "System Design Roadmap",
          completedItems: 6,
          totalItems: 12,
          percent: 50,
        },
      ],
    );
    expect(merged).toEqual({
      projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
      title: "System Design Roadmap",
      completedItems: 6,
      totalItems: 12,
      percent: 50,
    });
    if (!merged) throw new Error("expected merged snapshot");
    expect(aiProjectFingerprint(merged)).toBe(
      "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ|System Design Roadmap|6/12|50",
    );
  });

  it("parses text progress, builds sync requests, and returns plain messages", () => {
    expect(parseItemProgressText("8 of 16 tasks done")).toEqual({
      completedItems: 8,
      totalItems: 16,
      percent: 50,
    });
    expect(parseItemProgressText("75% complete")).toEqual({
      completedItems: null,
      totalItems: null,
      percent: 75,
    });

    const req = aiProjectSyncRequest(
      { apiOrigin: "http://127.0.0.1:8787", token: "k".repeat(32) },
      {
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
        title: "System Design Roadmap",
        completedItems: 6,
        totalItems: 12,
        percent: 50,
      },
    );
    expect(req.url).toBe("http://127.0.0.1:8787/growth/project-sync");
    expect(
      aiProjectResultMessage(200, {
        title: "System Design Roadmap",
        percent: 50,
        completedItems: 6,
        totalItems: 12,
      }),
    ).toBe("Synced System Design Roadmap: 50% (6 of 12).");
  });
});
