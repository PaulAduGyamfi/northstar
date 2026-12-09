// The rule for WORKER_CHROMIUM_PATH's text, shared by the setup check (NS-344) and the browser
// pool's heartbeat (NS-360 slice 2), so the running worker needn't load the setup check.

// Playwright's headless shell ignores the WebRTC flag the general filler needs (ADR-0042), so
// every general-filler session there is refused. Its install path names it, with a hyphen
// (`chrome-headless-shell`) or an underscore (the `chromium_headless_shell-<rev>` folder and its
// symlink, the older `headless_shell` binary); the file is never run.
export function isHeadlessShell(path: string): boolean {
  return /headless[-_]shell/i.test(path);
}
