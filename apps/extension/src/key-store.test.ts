import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  hasKey,
  type KeyBackend,
  type LocalArea,
  moveOldKey,
  readSettings,
  saveSettings,
} from "./key-store.js";

// The extension key's store (NS-532). The key is a fake ("test-key"); nothing here is real.

function fakes(local: Record<string, unknown> = {}, key: string | null = null) {
  const area = { ...local };
  let stored = key;
  const log: string[] = [];
  const keys: KeyBackend & { failSet?: boolean } = {
    get: async () => stored,
    set: async (token) => {
      if (keys.failSet) throw new Error("store failed");
      log.push("store.set");
      stored = token;
    },
  };
  const localArea: LocalArea & { set: (items: Record<string, string>) => Promise<void> } = {
    get: async (names) =>
      Object.fromEntries(names.filter((n) => n in area).map((n) => [n, area[n]])),
    remove: async (names) => {
      log.push(`local.remove:${names.join(",")}`);
      for (const n of names) delete area[n];
    },
    set: async (items) => {
      log.push(`local.set:${Object.keys(items).join(",")}`);
      Object.assign(area, items);
    },
  };
  return { area, keys, localArea, log, stored: () => stored };
}

describe("moving an older version's key", () => {
  it("moves a key from chrome.storage.local into the store, then removes the old copy", async () => {
    const f = fakes({ token: " test-key ", apiOrigin: "http://127.0.0.1:8787" });
    await moveOldKey(f.localArea, f.keys);
    expect([f.stored(), f.area, f.log]).toEqual([
      "test-key",
      { apiOrigin: "http://127.0.0.1:8787" },
      ["store.set", "local.remove:token"],
    ]);
  });

  it("keeps a newer key already in the store and still removes the old copy", async () => {
    const f = fakes({ token: "old-key" }, "new-key");
    await moveOldKey(f.localArea, f.keys);
    expect([f.stored(), f.area]).toEqual(["new-key", {}]);
  });

  it("leaves the old copy in place when the store can't take it, so the key is never lost", async () => {
    const f = fakes({ token: "test-key" });
    f.keys.failSet = true;
    await expect(moveOldKey(f.localArea, f.keys)).rejects.toThrow("store failed");
    expect(f.area).toEqual({ token: "test-key" });
  });

  it("does nothing a second time", async () => {
    const f = fakes({ token: "test-key" });
    await moveOldKey(f.localArea, f.keys);
    await moveOldKey(f.localArea, f.keys);
    expect(f.log).toEqual(["store.set", "local.remove:token"]);
  });

  it("clears an empty leftover without storing it", async () => {
    const f = fakes({ token: "" });
    await moveOldKey(f.localArea, f.keys);
    expect([f.stored(), f.area]).toEqual([null, {}]);
  });
});

describe("reading and saving settings", () => {
  it("reads the address from chrome.storage.local and the key from the store", async () => {
    const f = fakes({ apiOrigin: "http://127.0.0.1:9000" }, "test-key");
    expect(await readSettings(f.localArea, f.keys)).toEqual({
      ok: true,
      settings: { apiOrigin: "http://127.0.0.1:9000", token: "test-key" },
    });
  });

  it("reads an older version's key after moving it, and says no key once none is left", async () => {
    const moved = fakes({ token: "test-key" });
    const none = fakes();
    expect([
      (await readSettings(moved.localArea, moved.keys)).ok,
      moved.area,
      await hasKey(none.localArea, none.keys),
    ]).toEqual([true, {}, false]);
  });

  it("saves the key to the store and only the address to chrome.storage.local", async () => {
    const f = fakes();
    await saveSettings(f.localArea, f.keys, {
      apiOrigin: "http://127.0.0.1:8787",
      token: "test-key",
    });
    expect([f.stored(), f.area]).toEqual(["test-key", { apiOrigin: "http://127.0.0.1:8787" }]);
  });
});

// Content scripts can read chrome.storage.local but not the extension's own IndexedDB (they run
// in the page's origin). So the key must never reach chrome.storage.local, and no content script
// may reach for the store or the storage API at all.
describe("content scripts never read the key", () => {
  const SRC = import.meta.dirname;
  const manifest = JSON.parse(readFileSync(join(SRC, "..", "static", "manifest.json"), "utf8")) as {
    content_scripts: { js: string[] }[];
  };
  const contentSources = manifest.content_scripts
    .flatMap((c) => c.js)
    .map((js) => js.replace(/\.js$/, ".ts"));

  it("finds the manifest's content scripts", () => {
    expect(contentSources).toEqual(["udemy-content.ts", "ai-project-content.ts"]);
  });

  // What a content script imports runs in the page too, so its whole import graph is checked.
  function graph(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/from\s+["']\.\/([\w-]+)\.js["']/g)) graph(`${m[1]}.ts`, seen);
    return seen;
  }

  it("no content script, or anything it imports, touches storage, the store or IndexedDB", () => {
    const reached = contentSources.flatMap((f) => [...graph(f)]);
    const touching = reached.filter((f) =>
      /chrome\.storage|indexedDB|key-store|extensionKeys/.test(readFileSync(join(SRC, f), "utf8")),
    );
    expect(touching).toEqual([]);
  });

  it("no source puts the key in chrome.storage.local", () => {
    const sources = readdirSync(SRC).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const writers = sources.filter((f) => {
      const text = readFileSync(join(SRC, f), "utf8");
      // A storage.local write or read naming the key, outside the one-time move in key-store.ts.
      return f !== "key-store.ts" && /storage\.local[\s\S]{0,80}["']token["']/.test(text);
    });
    expect(writers).toEqual([]);
  });
});
