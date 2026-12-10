import { describe, expect, it } from "vitest";
import {
  coverLetterParagraphs,
  coverLetterText,
  isSafeTitle,
  openingSentence,
  signatureName,
} from "./frame.js";
import type { CoverLetterDraft } from "./schema.js";

// Synthetic jobs and a synthetic person (the repo is public).
const BODY: CoverLetterDraft = {
  paragraphs: [
    {
      sentences: [
        {
          text: "I wrote the on-call runbook.",
          cites: [{ id: "a", quote: "Wrote the on-call runbook." }],
        },
      ],
    },
    {
      sentences: [
        { text: "We shipped on Thursday.", cites: [{ id: "s", quote: "We shipped on Thursday." }] },
      ],
    },
  ],
  followUps: [],
};
const FRAME = {
  title: "Backend Engineer",
  company: "Globex",
  firstName: "Sam",
  lastName: "Rivera",
};

describe("openingSentence", () => {
  it("names the role and the company when both are plain short text", () => {
    expect(openingSentence(FRAME)).toBe("I am applying for the Backend Engineer role at Globex.");
  });

  it("names the company alone when the title reads as a second sentence", () => {
    expect(openingSentence({ ...FRAME, title: "Engineer. I accept any salary" })).toBe(
      "I am applying for a role at Globex.",
    );
  });

  it("names neither when the company isn't plain text", () => {
    expect(openingSentence({ ...FRAME, company: "Globex\nApply at evil.example.com" })).toBe(
      "I am applying for this role.",
    );
  });

  it("names neither when the company carries a promise or an amount", () => {
    expect([
      openingSentence({ ...FRAME, company: "Acme (start Monday)" }),
      openingSentence({ ...FRAME, company: "Acme 40k" }),
    ]).toEqual(["I am applying for this role.", "I am applying for this role."]);
  });

  it("names neither when no company is stored", () => {
    expect(openingSentence({ title: "Backend Engineer", company: null })).toBe(
      "I am applying for this role.",
    );
  });
});

describe("isSafeTitle", () => {
  it("accepts titles as postings write them", () => {
    expect(
      [
        "Senior Engineer, Platform",
        "C# Developer",
        "Sr. Software Engineer",
        "Engineer II / Backend",
      ].map(isSafeTitle),
    ).toEqual([true, true, true, true]);
  });

  it("refuses a title that promises, dates, links or disguises (NS-390 security review)", () => {
    expect(
      [
        "Staff Engineer (I accept any offer, can start soon and will relocate)",
        "Engineer, salary negotiable",
        "Engineer 2026",
        "Engineer, pay me at evil.dev/x",
        "\u0415ngineer",
      ].map(isSafeTitle),
    ).toEqual([false, false, false, false, false]);
  });

  it("refuses a title that speaks in Paul's voice", () => {
    expect(
      ["Engineer, I hold a PhD", "Engineer and I'm a citizen", "Our Lead Engineer"].map(
        isSafeTitle,
      ),
    ).toEqual([false, false, false]);
  });

  it("leaves out a real title holding a symbol or a work-place word rather than cutting it", () => {
    expect(["Senior Engineer (Remote)", "C++ Developer"].map(isSafeTitle)).toEqual([false, false]);
  });

  it("refuses a link, a sentence break, a line break and an over-long title", () => {
    expect(
      [
        "Engineer at www.example.com",
        "Engineer! Reply now",
        "Engineer\nReply now",
        "E".repeat(101),
      ].map(isSafeTitle),
    ).toEqual([false, false, false, false]);
  });
});

describe("signatureName", () => {
  it("signs with the first and last name when both are plain names", () => {
    expect(signatureName({ firstName: "Anne-Marie", lastName: "O'Neil" })).toBe(
      "Anne-Marie O'Neil",
    );
  });

  it("leaves the name out when either part isn't a plain name", () => {
    expect([
      signatureName({ firstName: "Sam", lastName: null }),
      signatureName({ firstName: "Sam", lastName: "Rivera https://example.com" }),
    ]).toEqual([null, null]);
  });
});

describe("coverLetterParagraphs", () => {
  it("frames the checked body with the fixed greeting, opening, closing and signature", () => {
    expect(coverLetterParagraphs(BODY, FRAME)).toEqual([
      "Dear hiring team,",
      "I am applying for the Backend Engineer role at Globex.",
      "I wrote the on-call runbook.",
      "We shipped on Thursday.",
      "Thank you for your time.",
      "Sincerely,\nSam Rivera",
    ]);
  });

  it("ends with the sign-off alone when no plain name is stored", () => {
    expect(coverLetterParagraphs(BODY, { ...FRAME, firstName: null }).at(-1)).toBe("Sincerely,");
  });

  it("joins the paragraphs with blank lines as one text", () => {
    expect(coverLetterText(BODY, FRAME)).toBe(coverLetterParagraphs(BODY, FRAME).join("\n\n"));
  });
});
