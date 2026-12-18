// The extension's two settings (NS-128): the API's address, kept in chrome.storage.local, and
// the key, kept in the extension's own store (key-store.ts, NS-532). The token is the
// extension's own, scoped to its endpoints (ADR-0019); it is never a site password.

export type Settings = { apiOrigin: string; token: string };

export const DEFAULT_API_ORIGIN = "http://127.0.0.1:8787";

// Loopback only: the extension key must never leave the machine.
const LOCAL_API = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

export function checkSettings(
  s: Settings,
): { ok: true; settings: Settings } | { ok: false; message: string } {
  const apiOrigin = s.apiOrigin.trim();
  const token = s.token.trim();
  if (!LOCAL_API.test(apiOrigin)) {
    return { ok: false, message: "The address must look like http://127.0.0.1:8787." };
  }
  if (token.length === 0) return { ok: false, message: "Paste your extension key first." };
  return { ok: true, settings: { apiOrigin, token } };
}
