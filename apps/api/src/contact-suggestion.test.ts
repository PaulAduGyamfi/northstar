import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { contactHints, suggestContact } from "./contact-suggestion.js";

describe("contact review after importing a resume", () => {
  it("only suggests a clear header, leaving ambiguous details blank", () => {
    expect(
      suggestContact("Ada Example\nDeveloper\nada@example.com  |  +1 (202) 555-0100\nExperience"),
    ).toEqual({
      firstName: "Ada",
      lastName: "Example",
      email: "ada@example.com",
      phone: "+1 (202) 555-0100",
    });
    expect(suggestContact("Software Engineer\na@example.com b@example.com\n2017 - 2021")).toEqual(
      {},
    );
    expect(suggestContact("Renée Test-Name\nEmail: r@example.com")).toEqual({
      firstName: "Renée",
      lastName: "Test-Name",
      email: "r@example.com",
    });
  });
  it("only returns a suggestion for the same active file and candidate", () => {
    const cache = contactHints();
    const text = "Ada Example\na@example.com";
    cache.note("a", text);
    expect(cache.find("a", null)).toBeUndefined();
    expect(cache.find("a", "replaced")).toBeUndefined();
    const hash = createHash("sha256").update(text).digest("hex");
    expect(cache.find("b", hash)).toBeUndefined();
    expect(cache.find("a", hash)?.email).toBe("a@example.com");
  });
});
