import { describe, expect, it } from "vitest";
import { answerFactual, knownWording } from "./factual-answer.js";
import { reusableFact } from "./reusable-fact.js";

describe("common factual questions", () => {
  it.each([
    ["Are you willing to relocate to London?", "willing_to_relocate", "", "yes"],
    ["Where are you currently located in Canada?", "current_location", "", "Boston"],
    ["Will your spouse require sponsorship?", "needs_sponsorship", "", "no"],
    ["How many years of experience do you have with Go-Gin?", "years_of_experience", "Go", "4"],
  ])("does not silently apply the broader setting to %s", (label, field, qualifier, value) => {
    expect(answerFactual(label, [{ field, qualifier, value }]).status).toBe("unanswered");
  });

  it.each([
    [
      "Please provide your LinkedIn profile URL *",
      "linkedin_url",
      "",
      "https://example.com/in/me",
      "https://example.com/in/me",
    ],
    [
      "Your portfolio website",
      "portfolio_url",
      "",
      "https://example.com/work",
      "https://example.com/work",
    ],
    ["Where are you based?", "current_location", "", "Toronto, ON", "Toronto, ON"],
    ["What is your notice period?", "notice_period", "", "3 weeks", "3 weeks"],
    ["When can you start?", "earliest_start_date", "", "2027-01-15", "2027-01-15"],
    ["Are you open to relocating?", "willing_to_relocate", "", "yes", "Yes"],
    ["Preferred work arrangement", "work_arrangement", "", "hybrid", "Hybrid"],
    ["How many years of experience do you have with C++?", "years_of_experience", "C++", "3", "3"],
    ["How many years of experience do you have in Go?", "years_of_experience", "Go", "5", "5"],
  ])(
    "keeps the same confirmed source for %s across grouping, preparation and the Gate",
    (label, field, qualifier, value, answer) => {
      const setting = { field, qualifier, value };
      const read = answerFactual(label, [setting]);
      expect(reusableFact(label)).toEqual({ field, qualifier });
      expect(read).toMatchObject({ status: "answered", answer, setting });
      expect(knownWording(label, read.canonical?.id ?? "", "", qualifier)).toBe(true);
    },
  );
  it.each([
    "Are you willing to relocate to Canada?",
    "Are you not willing to relocate?",
    "How many years of experience do you have with Go and Rust?",
    "How many years of experience do you have with Go/Rust?",
    "Who referred you?",
    "Are you eligible to work in Canada?",
    "LinkedIn profile of your manager",
    "GitHub profile",
    "LinkedIn profile URL\u200b",
    "Do you agree to our terms?",
    "Are you at least 18?",
    "What is your preferred location?",
    "Do you have more than 5 years of Go?",
    "Are you willing to work in the office?",
  ])("does not group %s", (label) => {
    expect(reusableFact(label)).toBeNull();
  });
});
