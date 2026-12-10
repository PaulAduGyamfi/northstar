import { describe, expect, it } from "vitest";
import { accountName, partName } from "./plain-words";

// Northstar's codes in words (NS-292 slice 4): what a person sees in place of each code.

describe("partName", () => {
  it("names the fixed parts in everyday words", () => {
    expect(partName("auto_apply")).toBe("Sending applications");
    expect(partName("worker:pipeline")).toBe("Background work");
    expect(partName("vault")).toBe("Saved passwords");
  });

  it("names a site's parts by the site, never its code", () => {
    expect(partName("source:greenhouse")).toBe("New jobs from Greenhouse");
    expect(partName("source:greenhouse:found")).toBe(
      "New jobs from companies Northstar found on Greenhouse",
    );
    expect(partName("source:workday:details")).toBe("Reading job descriptions from Workday");
    expect(partName("adapter:lever")).toBe("Applying on Lever");
    expect(partName("ats:ashby")).toBe("Ashby application pages");
    expect(partName("agent:mail-classify")).toBe("Sorting your email");
  });

  it("names a job board by its site and leaves its watch id out", () => {
    expect(partName("board:greenhouse:9f1c2b7e-0000-4000-8000-000000000001")).toBe(
      "A job board on Greenhouse",
    );
  });

  it("names an unknown code as a part of Northstar, never the code (NS-308)", () => {
    expect(partName("something_new:part")).toBe("A part of Northstar");
  });
});

describe("accountName", () => {
  it("names an employer account by employer and site, never by its key", () => {
    expect(accountName("workday:acme")).toBe("acme on Workday");
    expect(accountName("greenhouse:example-corp")).toBe("example corp on Greenhouse");
  });
});
