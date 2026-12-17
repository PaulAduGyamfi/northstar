import { describe, expect, it } from "vitest";
import { PLAIN_EMAIL_WORDS, plainEmailSaveWords } from "./plain-email";

// "Use my plain email on applications" (NS-479): the card says what the choice costs.
describe("the plain email card's words (NS-479)", () => {
  it("says a save worked, a signed-out save and any other failure apart", () => {
    expect([200, 401, 503].map(plainEmailSaveWords)).toEqual([
      "Saved.",
      "You are signed out. Sign in, then try again.",
      "That did not save. Try again in a moment.",
    ]);
  });

  it("names what matching loses without the tag, in the card's own words", () => {
    expect(PLAIN_EMAIL_WORDS.loses).toBe(
      "The tag tells Northstar which job an email is about. Without it, Northstar matches by thread or the company's own web address.",
    );
  });
});
