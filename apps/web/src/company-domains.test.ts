import { describe, expect, it } from "vitest";
import {
  activitySuggestions,
  answerWords,
  DomainsBody,
  domainWords,
  suggestionQuestion,
  suggestionSource,
} from "./company-domains";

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

  it("reads an older answer with no suggestions as unread", () => {
    const body = { companies: [] };
    expect(DomainsBody.parse(body).suggestions).toBe(null);
  });

  it("asks one plain question per suggestion, naming the address and the company", () => {
    const s = {
      companyId: "c1",
      company: "Example Co",
      domain: "example.com",
      source: "mail",
      jobTitle: null,
    } as const;
    expect([suggestionQuestion(s), suggestionQuestion({ ...s, company: " " })]).toEqual([
      "Is example.com the web address for Example Co?",
      "Is example.com the web address for this company?",
    ]);
  });

  it("says why Northstar thinks so for each source, naming a site's job", () => {
    expect([
      suggestionSource({ source: "mail", jobTitle: null }),
      suggestionSource({ source: "site", jobTitle: "Backend Engineer" }),
      suggestionSource({ source: "site", jobTitle: null }),
    ]).toEqual([
      "An email about one of your applications came from it. Gmail checked the sender.",
      "The job page for Backend Engineer is on it.",
      "A job page for this company is on it.",
    ]);
  });

  it("shows Activity at most three suggestions, a link past that, and nothing when unread", () => {
    const one = {
      companyId: "c1",
      company: "Example Co",
      domain: "example.com",
      source: "mail",
      jobTitle: null,
    } as const;
    const four = [1, 2, 3, 4].map((n) => ({ ...one, domain: `example${n}.com` }));
    expect([
      activitySuggestions(null),
      activitySuggestions([one]),
      activitySuggestions(four.slice(0, 3)).more,
      activitySuggestions(four).shown.length,
      activitySuggestions(four).more,
    ]).toEqual([{ shown: [], more: false }, { shown: [one], more: false }, false, 3, true]);
  });

  it("words each answer and refusal without the server's code", () => {
    const words = [
      answerWords("yes", 200, { answered: true }),
      answerWords("no", 200, { answered: true }),
      answerWords("yes", 409, { error: "not_suggested" }),
      answerWords("yes", 409, { error: "held_by_other" }),
      answerWords("yes", 409, { error: "not_added" }),
      answerWords("no", 503, { error: "unavailable" }),
      answerWords("yes", 401, null),
    ];
    expect(words.filter((w) => w.includes("_"))).toEqual([]);
    expect(words.slice(0, 5)).toEqual([
      "Saved the address.",
      "Okay. Northstar won't suggest it again.",
      "That one isn't waiting anymore. Nothing changed.",
      "Another company on your list has that address now. Nothing changed.",
      "Couldn't add that address. Nothing changed.",
    ]);
  });
});
