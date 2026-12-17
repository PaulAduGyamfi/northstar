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

  // NS-476: nothing loads LinkedIn in the background, so the extension holds no LinkedIn host.
  // Saving a posting the user has open reads that tab through activeTab after the click.
  it("allows only the local server as a host", () => {
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*"]);
  });

  it("asks for no optional hosts or permissions and accepts no connection from a web page", () => {
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });

  it("scopes content scripts to Udemy courses and Claude Artifacts and forwards via its service worker", () => {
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
      {
        matches: [
          "https://claude.ai/artifact/*",
          "https://*.claudeusercontent.com/*",
          "https://*.claude.site/*",
        ],
        js: ["ai-project-content.js"],
        all_frames: true,
        run_at: "document_idle",
      },
    ]);
  });

  it("is a Manifest V3 extension", () => {
    expect(manifest.manifest_version).toBe(3);
  });
});

it("uses transparent PNG exports of the app mark for Chrome and the toolbar", () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    expect(icons["16"]).toBeDefined();
    for (const [size, name] of Object.entries(icons)) {
      const png = readFileSync(new URL(`../static/${name}`, import.meta.url));
      expect(png.readUInt32BE(16)).toBe(Number(size));
      expect(png.readUInt32BE(20)).toBe(Number(size));
      expect(png[25]).toBe(6); // PNG truecolor with alpha
    }
  }
});
