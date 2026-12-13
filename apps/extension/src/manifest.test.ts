import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The permissions Paul grants when he loads the extension (extension.md: minimal permissions).
const manifest = JSON.parse(
  readFileSync(new URL("../static/manifest.json", import.meta.url), "utf8"),
);

describe("manifest.json", () => {
  it("asks only for activeTab, scripting and storage", () => {
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
  });

  it("can reach only the local API, on any port", () => {
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*"]);
  });

  it("runs a content script only on Udemy course player pages and forwards via its service worker", () => {
    expect(manifest.background).toEqual({
      service_worker: "background.js",
      type: "module",
    });
    expect(manifest.content_scripts).toEqual([
      {
        matches: ["https://www.udemy.com/course/*/learn/*"],
        js: ["udemy-content.js"],
        run_at: "document_idle",
      },
    ]);
  });

  it("is a Manifest V3 extension", () => {
    expect(manifest.manifest_version).toBe(3);
  });
});
