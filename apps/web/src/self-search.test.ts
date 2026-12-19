import { describe, expect, it } from "vitest";
import { REACH_FAILED } from "./plain-words";
import { lastLine, recordWords, searchLinks, searchView } from "./self-search";

// "Search yourself" (NS-561). An invented name and title.
const NAME = { firstName: "Alex", lastName: "Example" };

describe("searchLinks", () => {
  it("opens a Google search and a LinkedIn people search for your name and first job title", () => {
    expect(searchLinks(NAME, ["Backend Engineer", "Platform Engineer"])).toEqual([
      {
        label: "Search Google",
        href: "https://www.google.com/search?q=%22Alex%20Example%22%20Backend%20Engineer",
      },
      {
        label: "Search LinkedIn",
        href: "https://www.linkedin.com/search/results/people/?keywords=%22Alex%20Example%22%20Backend%20Engineer",
      },
    ]);
  });

  it("searches your name alone when no job title is saved", () => {
    expect(searchLinks(NAME, [])[0]?.href).toBe(
      "https://www.google.com/search?q=%22Alex%20Example%22",
    );
  });

  it("gives no links without a saved name", () => {
    expect([
      searchLinks(null, ["Engineer"]),
      searchLinks({ firstName: " ", lastName: "X" }, []),
    ]).toEqual([[], []]);
  });

  it("encodes characters that would change the address", () => {
    const href = searchLinks({ firstName: "A&B", lastName: "C#D" }, ["x?y=1"])[0]?.href ?? "";
    expect(href).toBe("https://www.google.com/search?q=%22A%26B%20C%23D%22%20x%3Fy%3D1");
  });
});

describe("lastLine", () => {
  it("says you haven't looked yet before the first check", () => {
    expect(lastLine(null, true)).toBe("You haven't searched for yourself here yet.");
  });

  it("says when you last looked, and that it's time again when it is", () => {
    expect([
      lastLine("2026-12-01T12:00:00.000Z", false),
      lastLine("2026-10-01T12:00:00.000Z", true),
    ]).toEqual([
      "You last looked on Dec 1, 2026.",
      "You last looked on Oct 1, 2026. It's a good time to look again.",
    ]);
  });
});

describe("recordWords", () => {
  it("thanks you after a check is saved", () => {
    expect(recordWords(200)).toBe("Saved. This page will suggest looking again in a month.");
  });

  it("says Northstar couldn't be reached otherwise", () => {
    expect(recordWords(503)).toBe(REACH_FAILED);
  });
});

describe("searchView", () => {
  it("shows the links when the name is saved", () => {
    expect(searchView({ readable: true, name: NAME }, []).kind).toBe("links");
  });

  it("asks for the name only when contact details were read and hold none", () => {
    expect(searchView({ readable: true, name: null }, [])).toEqual({ kind: "no_name" });
  });

  it("says the name can't be read, never asking for it, when contact details couldn't be read", () => {
    expect(searchView({ readable: false }, ["Engineer"])).toEqual({ kind: "unreadable" });
  });
});
