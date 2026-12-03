import { describe, expect, it } from "vitest";
import { fillWords, GENERIC_INTRO, GenericPackageBody, genericLines } from "./generic-package";

// A synthetic any-career-site application as the API answers it.
const body: GenericPackageBody = {
  fields: [
    { label: "First name", required: true, fill: { from: "contact", field: "firstName" } },
    {
      label: "Are you authorized to work in the United States?",
      required: true,
      fill: { from: "value", value: "Yes" },
    },
    { label: null, required: true, fill: { from: "resume" } },
  ],
  laterPages: [
    { fill: { from: "contact", field: "email" }, maxUses: 1 },
    { fill: { from: "value", value: "I like what you build." }, maxUses: 3 },
  ],
};

describe("genericLines", () => {
  it("says what fills each box in the form's order, then what later pages may use", () => {
    expect(genericLines(body)).toEqual([
      GENERIC_INTRO,
      "First name: your first name",
      "Are you authorized to work in the United States?: Yes",
      "A question with no label: your resume",
      "If the form has more pages, Northstar may also use:",
      "your email address (once)",
      "I like what you build. (up to 3 times)",
    ]);
  });

  it("says when the first page gets nothing, and adds no later-pages part when there is none", () => {
    expect(genericLines({ fields: [], laterPages: [] })).toEqual([
      GENERIC_INTRO,
      "It fills nothing on the form's first page.",
    ]);
  });
});

describe("fillWords", () => {
  it("names each contact detail and the resume, never a value", () => {
    expect(
      (["firstName", "lastName", "email", "phone"] as const).map((field) =>
        fillWords({ from: "contact", field }),
      ),
    ).toEqual(["your first name", "your last name", "your email address", "your phone number"]);
    expect(fillWords({ from: "resume" })).toBe("your resume");
  });
});

describe("GenericPackageBody", () => {
  it("refuses an answer that carries a contact value the API never sends", () => {
    const withValue = {
      fields: [{ label: "Email", required: true, fill: { from: "contact", field: "address" } }],
      laterPages: [],
    };
    expect(GenericPackageBody.safeParse(withValue).success).toBe(false);
  });
});
