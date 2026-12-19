import { expect, it, vi } from "vitest";
import { publicBadges } from "./public-badges.js";

const url = "https://www.credly.com/badges/example";
const payload = {
  id: "example",
  issuer: "Example College",
  issuedOn: "2026-01-02",
  badge: { name: "Design", skills: ["Figma"] },
  recipient: { identity: "user@example.com" },
};
const resolve = async () => ["93.184.216.34"];
it("caches only within a recipient, sends no credentials and enforces a sliding cap", async () => {
  let clock = 0;
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    expect(init?.credentials).toBe("omit");
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    return Response.json(payload);
  });
  const read = publicBadges({ resolve, fetch }, () => clock);
  for (let i = 0; i < 2; i++)
    expect((await read(url, "a", "user@example.com"))[0]?.mode).toBe("verified");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((await read(url, "b", "other@example.com"))[0]?.mode).toBe("public_record");
  for (let i = 2; i < 40; i++) await read(url, String(i), "");
  await expect(read(url, "c", "")).rejects.toThrow();
  clock = 3600000;
  expect(await read(url, "a", "")).toHaveLength(1);
});
it("rejects private addresses, redirects and oversized responses", async () => {
  const fetch = vi.fn(async () => Response.redirect("https://example.com"));
  await expect(
    publicBadges({ resolve: async () => ["127.0.0.1"], fetch })(url, "a", ""),
  ).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  expect(await publicBadges({ resolve, fetch })(url, "a", "")).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(
    publicBadges({ resolve, fetch: async () => new Response("a".repeat(524289)) })(url, "a", ""),
  ).rejects.toThrow();
});
