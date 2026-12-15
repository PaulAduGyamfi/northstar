import { describe, expect, it } from "vitest";
import {
  dataUrlBase64,
  fileProblem,
  MAX_RESUME_BYTES,
  NO_KEY,
  needsFileReview,
  READING,
  RESUME_TIMED_OUT,
  ResumeResult,
  resumeResultWords,
  resumeSaved,
  SIGNED_OUT,
  UNREACHABLE,
} from "./resume";

// "Add your resume" (NS-299): the page's checks and words. Plain code, no browser.
const BANNED = [
  "package",
  "payload",
  "gate",
  "kill switch",
  "breaker",
  "dead letter",
  "subsystem",
  "worker",
  "temporal",
  "atom",
  "canonical",
  "tenant",
  "ats",
  "idempotency",
  "migration",
  "api",
];

const ok = (body: ResumeResult) => resumeResultWords(200, body);

describe("resumeResultWords", () => {
  it("says how many jobs and lines of experience it added", () => {
    expect(ok({ outcome: "added", jobs: 4, lines: 37 })).toBe(
      "Added: 4 jobs and 37 lines of experience.",
    );
    expect(ok({ outcome: "added", jobs: 1, lines: 1 })).toBe(
      "Added: 1 job and 1 line of experience.",
    );
  });

  it("says Career DNA will update later when it couldn't be rebuilt now, after saying what was added", () => {
    expect(ok({ outcome: "added", jobs: 4, lines: 37, careerDnaLater: true })).toBe(
      "Added: 4 jobs and 37 lines of experience. Your Career DNA will update the next time you add your resume.",
    );
  });

  it("says Career DNA will update later after the same resume too, when its rebuild failed again", () => {
    expect(ok({ outcome: "unchanged", careerDnaLater: true })).toBe(
      "This is the resume you already added. Nothing changed. Your Career DNA will update the next time you add your resume.",
    );
  });

  it("says nothing changed when it's the resume already added", () => {
    expect(ok({ outcome: "unchanged" })).toBe(
      "This is the resume you already added. Nothing changed.",
    );
  });

  it("gives a fix to try when the file couldn't be read or matched", () => {
    expect(ok({ outcome: "unreadable" })).toBe(
      "Northstar couldn’t read any text. Try an unlocked file where you can copy the text. For a scan, save a searchable copy first.",
    );
    expect(ok({ outcome: "not_matched" })).toBe(
      "Northstar read the file but couldn't verify all the details. Check the names, dates and links, then try again.",
    );
  });

  it.each([
    ["role", "job", "job title, employer and dates"],
    ["education", "school entry", "school, degree and dates"],
    ["atom", "work example", "Your saved profile is unchanged"],
    ["skill", "skill", "Spell out the skill"],
    ["certification", "certificate", "full name and date"],
    ["link", "link", "https://"],
  ])(
    "identifies the %s entry and suggests a specific fix without repeating private text",
    (reason, label, tip) => {
      const result = ResumeResult.parse({
        outcome: "not_matched",
        reason,
        itemNumber: 2,
        text: "Synthetic detail",
      });
      expect(result).toEqual({ outcome: "not_matched", reason, itemNumber: 2 });
      expect(resumeSaved(200, result)).toBe(false);
      const words = ok(result);
      expect(words).toContain(`couldn't verify ${label} 2.`);
      expect(words).toContain(tip);
      expect(words).not.toMatch(/PDF|Synthetic detail/i);
    },
  );

  it("does not invent an item number when the reader supplied only a section", () => {
    expect(ok({ outcome: "not_matched", reason: "skill" })).toContain("couldn't verify a skill.");
  });

  it.each([
    ["refused", "declined this file", "contains only your resume"],
    ["truncated", "stopped before it finished", "shorter copy"],
    ["invalid_output", "couldn't use the result", "single-column copy"],
  ])("explains a %s result separately from file verification", (reason, problem, fix) => {
    const words = ok(ResumeResult.parse({ outcome: "not_matched", reason }));
    expect(words).toContain(problem);
    expect(words).toContain(fix);
    expect(words).not.toMatch(/verify|PDF/);
  });

  it("keeps the saved outcome, link count and any Career DNA notice together", () => {
    const result = ResumeResult.parse({
      outcome: "added",
      jobs: 1,
      lines: 2,
      skippedLinks: 1,
      careerDnaLater: true,
    });
    expect(resumeSaved(200, result)).toBe(true);
    expect(ok(result)).toBe(
      "Added: 1 job and 2 lines of experience. Northstar skipped 1 link entry with no full web address. Your file is unchanged. To include a link, use its full address starting with https:// and upload again. Your Career DNA will update the next time you add your resume.",
    );
    expect(ok({ outcome: "added", jobs: 1, lines: 2, skippedLinks: 3 })).toContain(
      "skipped 3 link entries",
    );
  });

  it("rejects free text in place of a reason and invalid counts", () => {
    for (const result of [
      { outcome: "not_matched", reason: "Synthetic detail" },
      { outcome: "not_matched", reason: "link", itemNumber: 0 },
      { outcome: "added", jobs: 1, lines: 2, skippedLinks: 1.5 },
    ])
      expect(ResumeResult.safeParse(result).success).toBe(false);
  });

  it("says the Claude key is missing, and how to give it, when the server has none", () => {
    expect(resumeResultWords(503, null, "no_key")).toBe(NO_KEY);
  });

  it("says Northstar is paused when the model was held back", () => {
    expect(resumeResultWords(503, null, "paused")).toBe("Northstar is paused; try again later.");
  });

  it("says to try again later when Northstar couldn't finish", () => {
    expect(resumeResultWords(503, null, "unavailable")).toBe(
      "Northstar couldn't finish reading it right now. Try again in a few minutes.",
    );
    expect(resumeResultWords(500, null)).toBe(
      "Northstar couldn't finish reading it right now. Try again in a few minutes.",
    );
  });

  it("says to add the same file again after a timeout, since that is safe", () => {
    expect(RESUME_TIMED_OUT).toBe(
      "No answer in time. Wait a minute, then add the same file again: if it was already added, Northstar will say so.",
    );
  });

  it("words an input the server's size limit refused as the size fix", () => {
    expect(resumeResultWords(400, null, "invalid_input")).toBe(
      "That file is bigger than 5 MB. Try saving it as a PDF without pictures.",
    );
  });

  it("words each refusal as a fix, never a code", () => {
    expect([
      resumeResultWords(400, null, "file_type"),
      resumeResultWords(400, null, "file_name"),
      resumeResultWords(400, null, "too_large"),
      resumeResultWords(413, null, "too_large"),
      resumeResultWords(400, null, "empty"),
      resumeResultWords(401, null, "unauthenticated"),
    ]).toEqual([
      "Northstar reads PDF, Word (.docx) and plain text files. Try saving it as a PDF.",
      "Northstar reads PDF, Word (.docx) and plain text files. Try saving it as a PDF.",
      "That file is bigger than 5 MB. Try saving it as a PDF without pictures.",
      "That file is bigger than 5 MB. Try saving it as a PDF without pictures.",
      "Northstar couldn’t read any text. Try an unlocked file where you can copy the text. For a scan, save a searchable copy first.",
      SIGNED_OUT,
    ]);
  });
});

describe("fileProblem", () => {
  it("lets a PDF, Word or text file up to 5 MB through", () => {
    for (const name of ["Resume.PDF", "cv.docx", "me.txt", "me.md"]) {
      expect(fileProblem({ name, size: MAX_RESUME_BYTES })).toBeNull();
    }
  });

  it("stops another file type, an empty file and one over 5 MB before sending", () => {
    expect([
      fileProblem({ name: "resume.pages", size: 10 }),
      fileProblem({ name: "resume", size: 10 }),
      fileProblem({ name: "resume.pdf", size: 0 }),
      fileProblem({ name: "resume.pdf", size: MAX_RESUME_BYTES + 1 }),
    ]).toEqual([
      "Northstar reads PDF, Word (.docx) and plain text files. Try saving it as a PDF.",
      "Northstar reads PDF, Word (.docx) and plain text files. Try saving it as a PDF.",
      "Northstar couldn’t read any text. Try an unlocked file where you can copy the text. For a scan, save a searchable copy first.",
      "That file is bigger than 5 MB. Try saving it as a PDF without pictures.",
    ]);
  });
});

describe("dataUrlBase64", () => {
  it("takes the content out of a data URL", () => {
    expect([
      dataUrlBase64("data:application/pdf;base64,JVBERi0="),
      dataUrlBase64("data:;base64,QQ=="),
      dataUrlBase64("data:application/octet-stream;base64,"),
    ]).toEqual(["JVBERi0=", "QQ==", ""]);
  });

  it("refuses anything that isn't a base64 data URL", () => {
    expect([
      dataUrlBase64("https://example.com/;base64,QQ=="),
      dataUrlBase64("data:text/plain,hello"),
      dataUrlBase64("data:text/plain,x;base64,QQ=="),
    ]).toEqual([null, null, null]);
  });
});

describe("the page's words", () => {
  it("uses none of the words a non-technical person would have to ask about", () => {
    const texts = [
      READING,
      RESUME_TIMED_OUT,
      UNREACHABLE,
      SIGNED_OUT,
      ok({ outcome: "added", jobs: 2, lines: 9 }),
      ok({ outcome: "added", jobs: 2, lines: 9, careerDnaLater: true }),
      ok({ outcome: "unchanged" }),
      ok({ outcome: "unchanged", careerDnaLater: true }),
      ok({ outcome: "unreadable" }),
      ok({ outcome: "not_matched" }),
      resumeResultWords(503, null, "paused"),
      resumeResultWords(503, null, "unavailable"),
      resumeResultWords(400, null, "file_type"),
      resumeResultWords(400, null, "too_large"),
    ];
    for (const text of texts) {
      for (const word of BANNED) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(text), `"${word}" in "${text}"`).toBe(false);
      }
    }
  });
});

it("only asks for another click when the document has flags or was not checked", () => {
  const clean = { checked: true, comments: false, hiddenText: false, metadata: false };
  expect(needsFileReview("resume.docx", clean)).toBe(false);
  expect(needsFileReview("resume.docx", { ...clean, comments: true })).toBe(true);
  expect(needsFileReview("resume.pdf", { ...clean, checked: false })).toBe(true);
  expect(needsFileReview("resume.txt", { ...clean, checked: false })).toBe(false);
  expect(needsFileReview("resume.md", { ...clean, checked: false })).toBe(false);
});

describe("saved upload result", () => {
  it("clears selection only for a confirmed import or unchanged resume", () => {
    expect(resumeSaved(200, { outcome: "added", jobs: 0, lines: 0 })).toBe(true);
    expect(resumeSaved(200, { outcome: "unchanged" })).toBe(true);
    expect(resumeSaved(200, { outcome: "unreadable" })).toBe(false);
    expect(resumeSaved(200, { outcome: "not_matched" })).toBe(false);
    expect(resumeSaved(200, null)).toBe(false);
    expect(resumeSaved(503, { outcome: "unchanged" })).toBe(false);
  });
});

it("reports a partial import as saved without asking for a rewrite", () => {
  const result = ResumeResult.parse({
    outcome: "added",
    jobs: 2,
    lines: 9,
    skippedDetails: 1,
    careerDnaLater: true,
  });
  expect(resumeSaved(200, result)).toBe(true);
  expect(ok(result)).toContain("details it couldn’t verify from 1 entry");
  expect(ok(result)).toContain("Your file is unchanged.");
  expect(ok(result)).toContain("Career DNA");
  expect(ok(result)).not.toMatch(/try again|bullet/i);
});
