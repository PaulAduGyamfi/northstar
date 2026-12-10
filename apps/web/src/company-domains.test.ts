import { describe, expect, it } from "vitest";
import { DomainsBody, domainWords } from "./company-domains";

describe("company web addresses", () => {
  it("says what an add or a remove did", () => {
    expect([
      domainWords("add", 200, { saved: true }),
      domainWords("add", 200, { saved: false }),
      domainWords("remove", 200, { saved: true }),
      domainWords("remove", 200, { saved: false }),
    ]).toEqual([
      "Saved the address.",
      "That address was already saved.",
      "Removed the address.",
      "That address was already gone.",
    ]);
  });

  it("words each refusal without the server's code or the address", () => {
    const words = [
      domainWords("add", 400, { error: "invalid_domain" }),
      domainWords("add", 400, { error: "shared_domain" }),
      domainWords("add", 409, { error: "held_by_other" }),
      domainWords("add", 404, { error: "not_found" }),
      domainWords("add", 503, { error: "unavailable" }),
      domainWords("add", 401, null),
    ];
    expect(words.filter((w) => w.includes("_"))).toEqual([]);
    expect(words[2]).toBe("Another company on your list has that address. Remove it there first.");
    expect(words[4]).toBe("Couldn't save that right now. Nothing changed. Try again in a minute.");
  });

  it("reads the API's list", () => {
    const body = { companies: [{ companyId: "c1", name: "Example Co", domains: ["example.com"] }] };
    expect(DomainsBody.safeParse(body).success).toBe(true);
    expect(DomainsBody.safeParse({ companies: [{ companyId: "c1" }] }).success).toBe(false);
  });
});
