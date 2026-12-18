import { extensionKeys, hasKey, moveOldKey, saveSettings } from "./key-store.js";
import { checkSettings, DEFAULT_API_ORIGIN } from "./settings.js";

// The options page: Northstar's address and the extension key (NS-128). The address lives in
// chrome.storage.local; the key lives in the extension's own store (NS-532), where no content
// script can read it. Both stay on Paul's machine only.

const form = document.getElementById("options") as HTMLFormElement;
const apiOrigin = document.getElementById("apiOrigin") as HTMLInputElement;
const token = document.getElementById("token") as HTMLInputElement;
const status = document.getElementById("status") as HTMLParagraphElement;
const keys = extensionKeys();

void (async () => {
  const saved = await hasKey(chrome.storage.local, keys);
  const stored = await chrome.storage.local.get(["apiOrigin"]);
  apiOrigin.value = String(stored.apiOrigin ?? DEFAULT_API_ORIGIN);
  // The key is never shown again once saved; an empty field keeps the stored one.
  token.placeholder = saved ? "Saved. Paste a new one to replace it." : "Extension key";
})();

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void (async () => {
    // A key an older version left behind is moved first, so an empty field keeps it.
    await moveOldKey(chrome.storage.local, keys);
    const checked = checkSettings({
      apiOrigin: apiOrigin.value,
      token: token.value || ((await keys.get()) ?? ""),
    });
    if (!checked.ok) {
      status.textContent = checked.message;
      return;
    }
    await saveSettings(chrome.storage.local, keys, checked.settings);
    token.value = "";
    token.placeholder = "Saved. Paste a new one to replace it.";
    status.textContent = "Saved.";
  })().catch(() => {
    // The store refused: nothing is said to be saved.
    status.textContent = "Couldn't save your extension key. Try again.";
  });
});
