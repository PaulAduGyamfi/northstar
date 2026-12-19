import { STACK_TERMS } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { namesSpellingOf, STACK_ALIASES, sameStackTerm } from "./stack-aliases.js";

describe("STACK_ALIASES (NS-566, PRF-005)", () => {
  it("keys every alias group by a fixed stack term", () => {
    for (const term of Object.keys(STACK_ALIASES)) expect(STACK_TERMS).toContain(term);
  });

  it("puts no spelling in two groups, nor a group's own name among another's aliases", () => {
    const seen = new Map<string, string>();
    for (const [term, aliases] of Object.entries(STACK_ALIASES)) {
      for (const name of [term, ...aliases.map((a) => a.name)]) {
        const key = name.toLowerCase();
        expect(seen.get(key) ?? term).toBe(term);
        seen.set(key, term);
      }
    }
  });
});

describe("namesSpellingOf (NS-566)", () => {
  it("reads another spelling of a term as the term, either way round", () => {
    expect(namesSpellingOf("Five years of Postgres", "PostgreSQL")).toBe(true);
    expect(namesSpellingOf("Runs on k8s clusters", "Kubernetes")).toBe(true);
    expect(namesSpellingOf("Services in Golang", "Go")).toBe(true);
    expect(namesSpellingOf("Tuned PostgreSQL queries", "Postgres")).toBe(true);
  });

  it("reads every listed spelling as its own group's term, and as no other term", () => {
    for (const [term, aliases] of Object.entries(STACK_ALIASES)) {
      for (const alias of aliases) {
        const text = `Built it with ${alias.name}.`;
        expect(namesSpellingOf(text, term)).toBe(true);
        for (const other of Object.keys(STACK_ALIASES)) {
          if (other !== term) expect(namesSpellingOf(text, other)).toBe(false);
        }
      }
    }
  });

  // Each spelling inside other names it must never stand for, whatever their capitals.
  const TRAPS: [string, string][] = [
    ["APIs in Node.JS", "JavaScript"],
    ["Next.JS and Vue.JS sites", "JavaScript"],
    ["Charts in D3.JS", "JavaScript"],
    ["Models with mongoose", "MongoDB"],
    ["Ported to ASP.dotnet", ".NET"],
    ["Ran pg.Postgres scripts", "PostgreSQL"],
  ];

  it("never reads a spelling that follows a dot as its term", () => {
    for (const [text, term] of TRAPS)
      expect([text, namesSpellingOf(text, term)]).toEqual([text, false]);
  });

  it("never merges names that only look alike", () => {
    expect(namesSpellingOf("Java services", "JavaScript")).toBe(false);
    expect(namesSpellingOf("Built the API in Node.js", "JavaScript")).toBe(false);
    expect(namesSpellingOf("Maintained an AngularJS app", "Angular")).toBe(false);
  });

  it("needs the capitals of a short form that is part of other names", () => {
    expect(namesSpellingOf("Wrote JS tooling", "JavaScript")).toBe(true);
    expect(namesSpellingOf("next.js and vue.js sites", "JavaScript")).toBe(false);
  });

  it("still says no for an unrelated term", () => {
    expect(namesSpellingOf("Postgres and Redis", "Kafka")).toBe(false);
  });
});

describe("sameStackTerm (NS-566)", () => {
  it("finds the group a spelling belongs to, ignoring case", () => {
    expect(sameStackTerm("postgres")).toBe("PostgreSQL");
    expect(sameStackTerm("PostgreSQL")).toBe("PostgreSQL");
    expect(sameStackTerm("Terraform")).toBe(null);
  });
});
