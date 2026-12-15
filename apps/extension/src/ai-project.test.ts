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
  projectRecoveryLink,
  saveProjectSnapshot,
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

describe("project save recovery", () => {
  const settings = { apiOrigin: "http://127.0.0.1:8787", token: "k".repeat(32) };
  const snapshot = {
    projectUrl: "https://claude.ai/artifact/example",
    title: "Roadmap",
    percent: null,
    completedItems: null,
    totalItems: null,
  };
  it("retries one explicit transient failure and accepts a confirmed save", async () => {
    let calls = 0;
    const result = await saveProjectSnapshot(settings, snapshot, async () =>
      ++calls === 1
        ? Response.json({ error: "unavailable" }, { status: 503 })
        : Response.json({ synced: true, title: "Roadmap", percent: 0 }),
    );
    expect(calls).toBe(2);
    expect(result.status).toBe(200);
    expect(result.body.synced).toBe(true);
  });
  it("leaves removed projects alone and opens only the normalized artifact in Grow", async () => {
    let calls = 0;
    const result = await saveProjectSnapshot(settings, snapshot, async () => {
      calls++;
      return Response.json({ error: "project_removed" }, { status: 409 });
    });
    expect(calls).toBe(1);
    expect(aiProjectResultMessage(result.status, result.body)).toContain("Track project");
    expect(projectRecoveryLink(snapshot.projectUrl)).toBe(
      "http://northstar.localhost:3100/grow#track-claude=example",
    );
    expect(projectRecoveryLink("https://example.com/a?secret=private")).toBe(
      "http://northstar.localhost:3100/grow#ai-projects",
    );
  });
  it("distinguishes missing API, throttling, database failure, and ambiguous success", () => {
    expect(aiProjectResultMessage(404, null)).toContain("Update");
    expect(aiProjectResultMessage(429, null)).toContain("minute");
    expect(aiProjectResultMessage(503, null)).toContain("storage");
    expect(aiProjectResultMessage(200, {})).toContain("confirm");
  });
  it("does not replay a timeout", async () => {
    let calls = 0;
    const result = await saveProjectSnapshot(settings, snapshot, async () => {
      calls++;
      throw new DOMException("", "TimeoutError");
    });
    expect(calls).toBe(1);
    expect(result.status).toBe(408);
  });
});
