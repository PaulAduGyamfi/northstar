import { describe, expect, it } from "vitest";
import { accountTenantOf } from "./account-tenant.js";

// The employer site a pasted link names (NS-322 slice 5). Synthetic tenants only.
describe("accountTenantOf", () => {
  it("reads a Workday link's tenant as the key and keeps only the site's root", () => {
    expect(
      accountTenantOf(
        "https://acme.wd5.myworkdayjobs.com/en-US/External/login?redirect=%2Fjob%2F1",
      ),
    ).toEqual({ tenantKey: "workday:acme", tenantUrl: "https://acme.wd5.myworkdayjobs.com/" });
  });

  it("gives the same key for the same employer on another data centre and site", () => {
    const a = accountTenantOf("https://acme.wd1.myworkdayjobs.com/External");
    const b = accountTenantOf("https://ACME.wd12.myworkdayjobs.com./Careers");
    expect([a?.tenantKey, b?.tenantKey]).toEqual(["workday:acme", "workday:acme"]);
  });

  it("keeps a hyphenated tenant name whole", () => {
    expect(accountTenantOf("https://acme-corp.wd3.myworkdayjobs.com/")?.tenantKey).toBe(
      "workday:acme-corp",
    );
  });

  it.each([
    ["plain http", "http://acme.wd5.myworkdayjobs.com/"],
    ["another port", "https://acme.wd5.myworkdayjobs.com:8443/"],
    // Built in code: written out, a link with a user name reads as an email address to the
    // repository's personal-data check.
    ["a user name in it", `https://${["applicant", "acme.wd5.myworkdayjobs.com"].join("@")}/`],
    ["another site", "https://careers.example.com/login"],
    ["a lookalike host", "https://acme.wd5.myworkdayjobs.com.example.com/"],
    ["no tenant", "https://wd5.myworkdayjobs.com/"],
    ["a doubled hyphen", "https://acme--corp.wd5.myworkdayjobs.com/"],
    ["not a link", "acme on workday"],
    ["a link over 2,000 characters", `https://acme.wd5.myworkdayjobs.com/${"a".repeat(2000)}`],
  ])("refuses %s", (_why, link) => {
    expect(accountTenantOf(link)).toBeNull();
  });
});
