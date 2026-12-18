import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  hasKey,
  KEY_UNREADABLE,
  type KeyBackend,
  type LocalArea,
  moveOldKey,
  readSettings,
  saveSettings,
} from "./key-store.js";
import { DEFAULT_API_ORIGIN } from "./settings.js";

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
    setIfEmpty: async (token) => {
      if (keys.failSet) throw new Error("store failed");
      if (stored !== null) return false;
      log.push("store.set");
      stored = token;
      return true;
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

  it("keeps a key saved while the move runs, never putting the old one back", async () => {
    const f = fakes({ token: "old-key" });
    const get = f.localArea.get;
    // The options page saves a new key between the move's read of the old copy and its write.
    f.localArea.get = async (names) => {
      const answer = await get(names);
      await f.keys.set("new-key");
      return answer;
    };
    await moveOldKey(f.localArea, f.keys);
    expect([f.stored(), f.area]).toEqual(["new-key", {}]);
  });

  it("answers a message, never a thrown error, when the store can't be read", async () => {
    const f = fakes({}, "test-key");
    f.keys.get = async () => {
      throw new Error("store failed");
    };
    expect(await readSettings(f.localArea, f.keys)).toEqual({ ok: false, message: KEY_UNREADABLE });
  });

  it("reads an older version's key after moving it", async () => {
    const f = fakes({ token: "test-key" });
    expect([await readSettings(f.localArea, f.keys), f.area]).toEqual([
      { ok: true, settings: { apiOrigin: DEFAULT_API_ORIGIN, token: "test-key" } },
      {},
    ]);
  });

  it("says no key is saved when there is none", async () => {
    const f = fakes();
    expect(await hasKey(f.localArea, f.keys)).toBe(false);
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

  // What a content script imports runs in the page too, so its whole import graph is checked:
  // static, side-effect and dynamic imports, in this folder or a parent.
  function graph(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.\.?\/[\w./-]+)\.js["']/g)) {
      graph(join(file, "..", `${m[1]}.ts`), seen);
    }
    return seen;
  }

  it("no content script, or anything it imports, touches storage, the store or IndexedDB", () => {
    const reached = contentSources.flatMap((f) => [...graph(f)]);
    const touching = reached.filter((f) =>
      /chrome\.storage|indexedDB|key-store|extensionKeys/.test(readFileSync(join(SRC, f), "utf8")),
    );
    expect(touching).toEqual([]);
  });

  // Every write to chrome.storage.local names its keys in an object literal, and only these.
  const ALLOWED_LOCAL_KEYS = new Set(["apiOrigin", "githubUsername"]);
  const sources = readdirSync(SRC).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

  it("writes only the address and the GitHub name to chrome.storage.local, never the key", () => {
    const problems = sources.flatMap((f) => {
      const text = readFileSync(join(SRC, f), "utf8");
      return [...text.matchAll(/storage\.local\s*\.set\(\s*([\s\S]{0,200}?)\)/g)].flatMap((m) => {
        const arg = m[1] ?? "";
        const literal = /^\{([^{}]*)\}$/.exec(arg.trim());
        if (!literal) return [`${f}: set(${arg.trim()})`];
        const keys = (literal[1] ?? "")
          .split(",")
          .map((part) => part.split(":")[0]?.trim() ?? "")
          .filter((k) => k !== "");
        return keys.filter((k) => !ALLOWED_LOCAL_KEYS.has(k)).map((k) => `${f}: ${k}`);
      });
    });
    expect(problems).toEqual([]);
  });

  it("calls chrome.storage.local.set from the popup only, for the GitHub name", () => {
    const callers = sources.filter((f) =>
      /storage\.local\s*\.set\(/.test(readFileSync(join(SRC, f), "utf8")),
    );
    expect(callers).toEqual(["popup.ts"]);
  });

  it("saves the options page's settings only through the store's save", () => {
    const options = readFileSync(join(SRC, "options.ts"), "utf8");
    expect([/storage\.local\s*\.set/.test(options), /saveSettings\(/.test(options)]).toEqual([
      false,
      true,
    ]);
  });
});
