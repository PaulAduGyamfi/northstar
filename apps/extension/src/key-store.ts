import { checkSettings, DEFAULT_API_ORIGIN, type Settings } from "./settings.js";

// Where the extension key lives (NS-532, ADR-0080's later-code note): the extension's own
// IndexedDB, never chrome.storage.local. Content scripts run in the page's origin, so their
// IndexedDB is the page's; only the extension's own pages and its service worker (origin
// chrome-extension://<id>) can open this one. chrome.storage.local, by contrast, is readable by
// every content script, one of which runs in every frame of user-content sites. The API's address
// isn't a secret and stays in chrome.storage.local.

// The narrow surface the store needs: one value under one name.
export type KeyBackend = {
  get: () => Promise<string | null>;
  set: (token: string) => Promise<void>;
  // Stores the key only when none is stored, in one step, so a key saved meanwhile always wins.
  // Answers whether it stored this one.
  setIfEmpty: (token: string) => Promise<boolean>;
};

// chrome.storage.local, as far as the one-time move needs it.
export type LocalArea = {
  get: (keys: string[]) => Promise<Record<string, unknown>>;
  remove: (keys: string[]) => Promise<void>;
};

const DB_NAME = "northstar";
const STORE = "secrets";
const KEY = "extensionKey";

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

function open(idb: IDBFactory): Promise<IDBDatabase> {
  const r = idb.open(DB_NAME, 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore(STORE);
  };
  return request(r);
}

// The real backend over the extension's IndexedDB. One short transaction per call.
export function indexedDbBackend(idb: IDBFactory): KeyBackend {
  return {
    get: async () => {
      const db = await open(idb);
      try {
        const value = await request(db.transaction(STORE).objectStore(STORE).get(KEY));
        return typeof value === "string" && value.length > 0 ? value : null;
      } finally {
        db.close();
      }
    },
    set: async (token) => {
      const db = await open(idb);
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(token, KEY);
        await done(tx);
      } finally {
        db.close();
      }
    },
    setIfEmpty: async (token) => {
      const db = await open(idb);
      try {
        const tx = db.transaction(STORE, "readwrite");
        // add() refuses a name already stored: the check and the write are one transaction.
        const r = tx.objectStore(STORE).add(token, KEY);
        let stored = true;
        r.onerror = (event) => {
          if (r.error?.name !== "ConstraintError") return;
          // A key is already there: keep it, and let the transaction finish.
          stored = false;
          event.preventDefault();
        };
        await done(tx);
        return stored;
      } finally {
        db.close();
      }
    },
  };
}

// Moves a key an older version left in chrome.storage.local, once: it is copied only when the
// store has none (a newer key Paul saved wins), and the old copy is removed only after the copy
// is stored, so a failure never loses the key. Safe to call on every read.
export async function moveOldKey(local: LocalArea, keys: KeyBackend): Promise<void> {
  const old = (await local.get(["token"])).token;
  if (typeof old !== "string" || old.trim().length === 0) {
    // Nothing to move; an empty leftover is still cleared.
    if (old !== undefined) await local.remove(["token"]);
    return;
  }
  await keys.setIfEmpty(old.trim());
  await local.remove(["token"]);
}

export const KEY_UNREADABLE = "Couldn't read your extension key. Try again.";

// The saved settings, checked: the address from chrome.storage.local, the key from the store. A
// store that can't be read is a message, never a thrown error left on screen as "Saving…".
export async function readSettings(
  local: LocalArea,
  keys: KeyBackend,
): Promise<ReturnType<typeof checkSettings>> {
  try {
    await moveOldKey(local, keys);
    const stored = await local.get(["apiOrigin"]);
    return checkSettings({
      apiOrigin: String(stored.apiOrigin ?? DEFAULT_API_ORIGIN),
      token: (await keys.get()) ?? "",
    });
  } catch {
    return { ok: false, message: KEY_UNREADABLE };
  }
}

// Whether a key is saved, for the options page's placeholder. Never the key itself.
export async function hasKey(local: LocalArea, keys: KeyBackend): Promise<boolean> {
  await moveOldKey(local, keys);
  return (await keys.get()) !== null;
}

// Saves checked settings: the key to the store, the address to chrome.storage.local.
export async function saveSettings(
  area: { set: (items: Record<string, string>) => Promise<void> },
  keys: KeyBackend,
  settings: Settings,
): Promise<void> {
  await keys.set(settings.token);
  await area.set({ apiOrigin: settings.apiOrigin });
}

// The store this extension uses: its own origin's IndexedDB.
export const extensionKeys = (): KeyBackend => indexedDbBackend(indexedDB);
