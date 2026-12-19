import { expect, it } from "vitest";
import { badgeRows, badgeTarget } from "./badges.js";

it("constructs only canonical fixed hosts", () => {
  for (const url of [
    "https://www.credly.com@example.com/badges/x",
    "https://www.credential.net/../x",
    "https://credly.com/users/a?code=a",
    "https://www.credential.net/a#b",
  ])
    expect(badgeTarget(url)).toBeNull();
});
const sample = {
  id: "cert",
  issuer: { name: "Example Institute" },
  issuedOn: "2026-01-02",
  recipient: { identity: "learner@example.com" },
  badge: { name: "Data foundations", skills: [{ name: "Excel" }, "SQL"] },
};
it.each([
  "https://www.credential.net/cert",
  "https://www.credly.com/badges/cert/public_url",
  "https://credly.com/users/profile/badges",
])("parses structured skills from %s", (url) => {
  const target = badgeTarget(url);
  if (!target) throw Error();
  const from = (value: unknown, email = "learner@example.com") =>
    badgeRows(target, { data: target.profile ? [value] : value }, email);
  expect(from(sample)[0]).toMatchObject({
    mode: "verified",
    item: { skills: ["Excel", "SQL"], issuer: "Example Institute" },
  });
  expect(from(sample, "other@example.com")[0]?.mode).toBe("public_record");
  expect(from({ ...sample, revoked: true })).toEqual([]);
  expect(JSON.stringify(from(sample))).not.toContain("learner");
});
it("rejects malformed records and preserves the earliest expiry", () => {
  const target = badgeTarget("https://credly.com/badges/cert");
  if (!target) throw Error();
  const read = (patch: Record<string, unknown>) =>
    badgeRows(target, { ...sample, ...patch }, "learner@example.com");
  for (const patch of [
    { expires: 0 },
    { expires: "bad" },
    { revokedAt: "2026-01-01" },
    { expired: true },
    { status: "revoked" },
    { state: ["issued"] },
    { id: ["cert"] },
    { id: { toString: null } },
    { id: "wrong" },
  ])
    expect(read(patch)).toEqual([]);
  expect(
    read({ expires_at: "2026-09-01T12:30:00Z", expires: "2027-01-01" })[0]?.item.expiresAt,
  ).toBe("2026-09-01");
});
