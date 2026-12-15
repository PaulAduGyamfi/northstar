import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import AccountPage from "../app/settings/page";
import { ACCOUNT_SHORTCUTS } from "./account";
import { SETTINGS_GROUPS } from "./settings-index";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/settings",
}));
// The real control only appears after checking for browser support on mount.
vi.mock("../app/add-passkey", () => ({
  AddPasskey: () => <button type="button">Add a passkey</button>,
}));
vi.mock("../app/notifications", () => ({
  Notifications: () => <button type="button">Manage alerts</button>,
}));

afterEach(() => vi.unstubAllGlobals());

it("keeps all settings and sign-in actions reachable when summaries are unavailable", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (new URL(url).pathname === "/system/health")
      return Response.json({ overall: "healthy", subsystems: [] });
    return new Response(null, { status: 503 });
  });
  const html = renderToStaticMarkup(await AccountPage());
  const [shortcuts, directory] = html.split('id="all-settings"');
  const [career] = html.split('id="your-agent"');
  expect(career).toContain('aria-label="Career tools"');
  expect(career).toContain('href="/career-dna"');
  expect(career).toContain('href="/grow"');
  expect(career).toContain(">Grow</strong>");
  expect(shortcuts).toContain("Not known right now");
  for (const item of ACCOUNT_SHORTCUTS) expect(shortcuts).toContain(`href="${item.href}"`);
  for (const group of SETTINGS_GROUPS) {
    for (const item of group.pages) {
      expect(directory?.split(`href="${item.href}"`)).toHaveLength(2);
    }
  }
  expect(directory).toMatch(/id="notifications"[\s\S]*Manage alerts[\s\S]*Use dark mode/);
  expect(directory).toMatch(/Security[\s\S]*Add a passkey[\s\S]*Sign out/);
});

it("keeps sign-out accessible when health is unreadable", async () => {
  vi.stubGlobal("fetch", async () => Response.json({}));
  const html = renderToStaticMarkup(await AccountPage());
  expect(html).toContain("Sign out");
  expect(html).not.toContain('id="all-settings"');
});
