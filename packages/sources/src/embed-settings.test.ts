import { describe, expect, it } from "vitest";
import { blockedLine, EmbeddingSettingError, embeddingSettings } from "./embed-settings.js";

// Job embeddings in effect for one `jobs` command (NS-319 slice 5). Fake key only.

const KEY = { OPENAI_API_KEY: "test-key" };

const settingOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof EmbeddingSettingError ? error.setting : "other";
  }
};

describe("embeddingSettings", () => {
  // NS-398: on by default (Paul on #842). With no threshold anywhere it can't run, and says so.
  it("is on but blocked with nothing stored and nothing in the file, for want of a threshold", () => {
    expect(embeddingSettings(KEY, {})).toEqual({
      kind: "blocked",
      missing: "JOB_DUPLICATE_THRESHOLD",
    });
  });

  it("is off when the file turns it off and nothing is stored", () => {
    expect(embeddingSettings({ ...KEY, JOB_EMBEDDINGS: "off" }, {})).toEqual({ kind: "off" });
  });

  it("turns on from Paul's stored settings while the file says off", () => {
    expect(
      embeddingSettings(
        { ...KEY, JOB_EMBEDDINGS: "off" },
        { job_embeddings: "on", duplicate_threshold: "0.92" },
      ),
    ).toEqual({ kind: "on", apiKey: "test-key", threshold: 0.92 });
  });

  it("stays off when Paul turned it off while the file says on", () => {
    expect(
      embeddingSettings(
        { ...KEY, JOB_EMBEDDINGS: "on", JOB_DUPLICATE_THRESHOLD: "0.9" },
        { job_embeddings: "off" },
      ),
    ).toEqual({ kind: "off" });
  });

  it("stays off without a key or threshold when Paul turned it off while the file says on", () => {
    expect([
      embeddingSettings({ JOB_EMBEDDINGS: "on" }, { job_embeddings: "off" }),
      embeddingSettings(
        { JOB_EMBEDDINGS: "on", OPENAI_API_KEY: "change-me" },
        { job_embeddings: "off" },
      ),
    ]).toEqual([{ kind: "off" }, { kind: "off" }]);
  });

  it("reads a one-decimal threshold from the file as the jobs command always has", () => {
    expect(
      embeddingSettings({ ...KEY, JOB_EMBEDDINGS: "on", JOB_DUPLICATE_THRESHOLD: "0.9" }, {}),
    ).toEqual({ kind: "on", apiKey: "test-key", threshold: 0.9 });
  });

  it("takes Paul's stored threshold over the file's", () => {
    expect(
      embeddingSettings(
        { ...KEY, JOB_EMBEDDINGS: "on", JOB_DUPLICATE_THRESHOLD: "0.80" },
        { duplicate_threshold: "0.95" },
      ),
    ).toEqual({ kind: "on", apiKey: "test-key", threshold: 0.95 });
  });

  it("sends nothing and names the key when the app turns it on with no OpenAI key", () => {
    expect([
      embeddingSettings({}, { job_embeddings: "on", duplicate_threshold: "0.9" }),
      embeddingSettings(
        { OPENAI_API_KEY: "change-me" },
        { job_embeddings: "on", duplicate_threshold: "0.90" },
      ),
    ]).toEqual([
      { kind: "blocked", missing: "OPENAI_API_KEY" },
      { kind: "blocked", missing: "OPENAI_API_KEY" },
    ]);
  });

  it("sends nothing when the app turns it on before a threshold is chosen", () => {
    expect(embeddingSettings(KEY, { job_embeddings: "on" })).toEqual({
      kind: "blocked",
      missing: "JOB_DUPLICATE_THRESHOLD",
    });
  });

  it("still stops the command by name when the file turns it on without a key or threshold", () => {
    expect([
      settingOf(() => embeddingSettings({ JOB_EMBEDDINGS: "on" }, {})),
      settingOf(() => embeddingSettings({ ...KEY, JOB_EMBEDDINGS: "on" }, {})),
      settingOf(() => embeddingSettings({ ...KEY, JOB_EMBEDDINGS: "yes" }, {})),
      settingOf(() =>
        embeddingSettings({ ...KEY, JOB_EMBEDDINGS: "on", JOB_DUPLICATE_THRESHOLD: "0.3" }, {}),
      ),
    ]).toEqual([
      "OPENAI_API_KEY",
      "JOB_DUPLICATE_THRESHOLD",
      "JOB_EMBEDDINGS",
      "JOB_DUPLICATE_THRESHOLD",
    ]);
  });

  it("says in one line what is missing, never a value", () => {
    expect([blockedLine("OPENAI_API_KEY"), blockedLine("JOB_DUPLICATE_THRESHOLD")]).toEqual([
      "Spotting the same job twice is on, but OPENAI_API_KEY isn't set in the settings file; nothing was sent.",
      "Spotting the same job twice is on, but how alike two jobs must be isn't set yet; nothing was sent.",
    ]);
  });
});
