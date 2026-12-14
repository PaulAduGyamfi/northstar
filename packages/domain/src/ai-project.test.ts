import { describe, expect, it } from "vitest";
import {
  AddAiProjectInput,
  AiProjectSyncSnapshot,
  aiProjectCompletion,
  defaultProjectTitle,
  detectProjectProvider,
  normalizeArtifactUrl,
  projectTrackKey,
} from "./ai-project.js";

describe("AI project link helpers", () => {
  it("normalizes Claude artifact links and strips #no_universal_links", () => {
    const clean = normalizeArtifactUrl(
      "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
    );
    expect(clean).toBe("https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ");
    expect(detectProjectProvider(clean ?? "")).toBe("claude");
    expect(defaultProjectTitle(clean ?? "", "claude")).toBe("Claude Artifact (NYYAKu)");
  });

  it("detects common AI builders and rejects non-HTTPS or local URLs", () => {
    expect(detectProjectProvider("https://chatgpt.com/canvas/shared/abc")).toBe("chatgpt");
    expect(detectProjectProvider("https://gemini.google.com/share/123")).toBe("gemini");
    expect(detectProjectProvider("https://v0.dev/chat/xyz")).toBe("v0");
    expect(detectProjectProvider("https://bolt.new/~/sb1")).toBe("bolt");
    expect(detectProjectProvider("https://lovable.dev/projects/demo")).toBe("lovable");
    expect(detectProjectProvider("https://replit.com/@user/app")).toBe("replit");
    expect(detectProjectProvider("https://github.com/acme/rag-studio")).toBe("github");
    expect(defaultProjectTitle("https://github.com/acme/rag-studio", "github")).toBe("rag studio");
    expect(detectProjectProvider("https://example.com/demo")).toBe("other");

    expect(normalizeArtifactUrl("http://claude.ai/artifact/abc")).toBeNull();
    expect(normalizeArtifactUrl("https://localhost:3000/test")).toBeNull();
    expect(normalizeArtifactUrl("javascript:alert(1)")).toBeNull();
  });

  it("derives collision-free track keys and validates add inputs", () => {
    expect(projectTrackKey("Claude Artifact (NYYAKu)")).toBe("proj-claude-artifact-nyyaku");
    expect(projectTrackKey("RAG Studio", new Set(["proj-rag-studio", "proj-rag-studio-2"]))).toBe(
      "proj-rag-studio-3",
    );

    expect(
      AddAiProjectInput.safeParse({
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ#no_universal_links",
      }).success,
    ).toBe(true);
    expect(AddAiProjectInput.safeParse({ projectUrl: "not-a-url" }).success).toBe(false);

    expect(aiProjectCompletion({ completedItems: 6, totalItems: 12, percent: null })).toEqual({
      completedItems: 6,
      totalItems: 12,
      percent: 50,
    });
    expect(aiProjectCompletion({ percent: 75 })).toEqual({
      completedItems: null,
      totalItems: null,
      percent: 75,
    });
    expect(
      AiProjectSyncSnapshot.safeParse({
        projectUrl: "https://claude.ai/artifact/NYYAKuSHfaF4YLyPhJK2WJ",
        title: "Interactive Study Roadmap",
        completedItems: 4,
        totalItems: 10,
        percent: 40,
      }).success,
    ).toBe(true);
  });
});
