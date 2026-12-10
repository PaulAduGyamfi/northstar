import { describe, expect, it } from "vitest";
import { adapterFor } from "./adapters/index.js";
import { challengeOf, collectPage, pickForm } from "./browser/collect.js";
import { controlKey, RECORDED, recordedPage } from "./test/recorded.js";

// The adapters against RECORDED form structures (NS-142 slice 2, #76): the field names they fill
// must be fields the real forms have. Offline: the recordings are committed data. What the
// recordings showed the driver can't do yet is #353 (NS-255); those tests are there, not here.

const CONTACT = {
  firstName: "Ada",
  lastName: "Example",
  email: "ada@example.com",
  phone: "+1 555 0100",
};

describe("each adapter's fields are on its recorded form", () => {
  it.each(["greenhouse", "lever", "ashby", "ashby2026"] as const)(
    "every standard, resume and cover-letter field %s fills is a control on the recorded form",
    (ats) => {
      const a = adapterFor(ats === "ashby2026" ? "ashby" : ats);
      const keys = new Set(
        RECORDED[ats].controls.filter((c) => c.tag !== "button").map(controlKey),
      );
      const wanted = [
        ...Object.keys(a.standardFields(CONTACT)),
        a.resumeField,
        ...(a.coverLetterField === null ? [] : [a.coverLetterField]),
      ];
      expect(wanted.filter((k) => !keys.has(k))).toEqual([]);
    },
  );

  // The adapter's names are there as ids only. Since NS-316 the driver reads a name-less control by
  // its id, so it finds the fields the Greenhouse adapter fills. Whether the form opens is decided
  // by its refusals (refuse.test.ts): the recording kept no mark on its stand-in input.
  it("reads the recorded Greenhouse form's controls by their ids, with no name among them", () => {
    const named = RECORDED.greenhouse.controls.filter((c) => c.name !== undefined);
    const picked = pickForm(collectPage(null, recordedPage(RECORDED.greenhouse)).forms);
    const standard = picked?.fields.filter((f) =>
      ["first_name", "last_name", "email", "phone", "resume", "cover_letter"].includes(f.name),
    );
    expect([named, standard]).toEqual([
      [],
      [
        { name: "first_name", type: "text", required: true, by: "id" },
        { name: "last_name", type: "text", required: true, by: "id" },
        { name: "email", type: "text", required: true, by: "id" },
        { name: "phone", type: "tel", required: false, by: "id" },
        { name: "resume", type: "file", required: false, by: "id" },
        { name: "cover_letter", type: "file", required: false, by: "id" },
      ],
    ]);
  });
});

describe("the driver's in-page reader on a recorded Lever form", () => {
  it("reads the contact and resume fields the Lever adapter fills, as the page has them", () => {
    const picked = pickForm(collectPage(null, recordedPage(RECORDED.lever)).forms);
    const standard = picked?.fields.filter((f) =>
      ["name", "email", "phone", "resume"].includes(f.name),
    );
    expect(standard).toEqual([
      { name: "resume", type: "file", required: false },
      { name: "name", type: "text", required: true },
      { name: "email", type: "email", required: true },
      { name: "phone", type: "text", required: false },
    ]);
  });

  it("treats Lever's script-sized hCaptcha as a CAPTCHA, so Lever applications go to Paul's hands until #353 decides", () => {
    const { signals } = collectPage(null, recordedPage(RECORDED.lever));
    expect([signals.visibleCaptcha, challengeOf(signals)]).toEqual([true, "captcha"]);
  });
});

describe("the driver's in-page reader on the recorded SmartRecruiters posting page (slice 3)", () => {
  // The apply step answered with a bot check, so only the posting page could be recorded. It has
  // no form, so the driver opens no form there and the gateway hands the application to Paul.
  it("finds no form on the posting page, so a SmartRecruiters application becomes a handoff", () => {
    const page = collectPage(null, recordedPage(RECORDED.smartrecruiters));
    expect([page.forms, pickForm(page.forms)]).toEqual([[], null]);
  });
});

describe("the driver's in-page reader on the recorded Ashby page (slice 3)", () => {
  // Ashby builds its controls with no form element, so the driver opens no form and the gateway
  // hands the application to Paul: the existing refusal, not new handling.
  it("finds no form on the Ashby application page, so an Ashby application becomes a handoff", () => {
    const page = collectPage(null, recordedPage(RECORDED.ashby));
    expect([page.forms, pickForm(page.forms)]).toEqual([[], null]);
  });

  it("fills no phone by a system field name, since the recorded board asks phone as its own question", () => {
    const fields = Object.keys(adapterFor("ashby").standardFields(CONTACT));
    expect(fields).toEqual(["_systemfield_name", "_systemfield_email"]);
  });
});

describe("the driver's in-page reader on the 2026-12-10 Ashby recording (NS-373)", () => {
  const page = RECORDED.ashby2026;
  const ashbyClass = (c: (typeof page.controls)[number]): string => c.attrs?.class ?? "";

  // Still no form element: until a form-less reading is built on a full recording, an Ashby
  // application stays a handoff.
  it("finds no form on the newer Ashby page either, so an Ashby application is still a handoff", () => {
    const read = collectPage(null, recordedPage(page));
    expect([read.forms, pickForm(read.forms)]).toEqual([[], null]);
  });

  // The words a future driver would press by: one Submit button with Ashby's own class.
  it("has exactly one Submit Application button, marked by Ashby's own submit class", () => {
    const submits = page.controls.filter(
      (c) => c.tag === "button" && c.label === "Submit Application",
    );
    expect(submits.map(ashbyClass)).toEqual(["ashby-application-form-submit-button"]);
  });

  // Each Yes/No question: a Yes button, a No button, then its hidden checkbox, in that order.
  it("puts each Yes and No pair right before the hidden checkbox it answers", () => {
    const yes = page.controls.flatMap((c, i) => (c.label === "Yes" ? [i] : []));
    const pairs = yes.map((i) => [
      page.controls[i + 1]?.label,
      page.controls[i + 2]?.type,
      page.controls[i + 2]?.attrs?.tabindex,
    ]);
    // Three Yes/No questions on the recorded page, so an empty fixture can't pass.
    const pair = ["No", "checkbox", "-1"];
    expect(pairs).toEqual([pair, pair, pair]);
  });

  // The location box can't be filled by name or id: the reader would count it a combobox it can't
  // type into, which is why form-less filling needs more than this recording (spec, open questions).
  it("has a location combobox with neither a name nor an id", () => {
    const boxes = page.controls.filter((c) => c.role === "combobox");
    expect(boxes.map((c) => [c.name, c.id, ashbyClass(c)])).toEqual([
      [undefined, undefined, "ashby-application-form-input-autocomplete"],
    ]);
  });
});
