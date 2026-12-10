import { describe, expect, it } from "vitest";
import { fieldLine, fileProblem, fileResultWords, sendsFilesLine } from "./application-files";
import { batchItems, type QueueItem } from "./approvals";

// The files a job asks for beside the resume and cover letter (#794 item 11, slice B). Synthetic
// labels only.

describe("fieldLine", () => {
  it("says whether the form needs the file and whether Paul added it, the day in words", () => {
    expect([
      fieldLine({ fieldName: "q7", label: "Transcript", required: true, added: null }),
      fieldLine(
        {
          fieldName: "q8",
          label: "Work sample",
          required: false,
          added: { byteSize: 100, addedAt: "2026-12-10T12:00:00Z" },
        },
        "en-US",
      ),
    ]).toEqual([
      "Transcript. The form needs this one. You haven't added it.",
      "Work sample. The form says this one is optional. You added it on Dec 10, 2026.",
    ]);
  });
});

describe("fileProblem", () => {
  it("turns down a file that isn't a PDF, an empty one and one over 5 MB before sending", () => {
    expect([
      fileProblem({ name: "a.docx", size: 10 }),
      fileProblem({ name: "a.pdf", size: 0 }),
      fileProblem({ name: "a.pdf", size: 6 * 1024 * 1024 }),
      fileProblem({ name: "A.PDF", size: 10 }),
    ]).toEqual([
      "Northstar takes a PDF only. Save the file as a PDF and try again.",
      "That file is empty. Pick it again.",
      "That file is bigger than 5 MB. Save it as a smaller PDF.",
      null,
    ]);
  });
});

describe("fileResultWords", () => {
  it("words each answer the API gives", () => {
    expect([
      fileResultWords(200, { outcome: "added" }),
      fileResultWords(200, { outcome: "unchanged" }),
      fileResultWords(409, null, "not_open"),
      fileResultWords(409, null, "no_such_field"),
      fileResultWords(404, null, "not_found"),
      fileResultWords(401, null),
      fileResultWords(503, null, "unavailable"),
    ]).toEqual([
      "Added. Northstar will put it in this application.",
      "This is the file you already added. Nothing changed.",
      "This application isn't being made any more, so the file wasn't added.",
      "The job's form no longer asks for this file. Nothing was added.",
      "Northstar couldn't find this application. Nothing was added.",
      "You've been signed out. Sign in again, then add the file.",
      "Northstar couldn't save it right now. Try again in a few minutes.",
    ]);
  });
});

describe("To approve", () => {
  it("names the files a package sends on its card", () => {
    expect([sendsFilesLine(["Transcript"]), sendsFilesLine(["Transcript", "Work sample"])]).toEqual(
      [
        "This application also sends a file you added: Transcript. It goes exactly as you added it.",
        "This application also sends files you added: Transcript, Work sample. They go exactly as you added them.",
      ],
    );
  });

  it("never lists a package sending files Paul added under Decide several at once", () => {
    const item = (requestId: string, extraFiles: string[] | null): QueueItem => ({
      requestId,
      kind: "application_package",
      subject: `application_package:${requestId}`,
      requestedAt: "2026-12-10T12:00:00Z",
      edited: false,
      extraFiles,
    });
    expect(
      batchItems([item("a", ["Transcript"]), item("b", null), item("c", [])]).map(
        (i) => i.requestId,
      ),
    ).toEqual(["b", "c"]);
  });
});
