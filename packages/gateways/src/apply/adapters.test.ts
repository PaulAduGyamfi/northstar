import { APPLY_ATS, DETERMINISTIC_ADAPTER_ATS } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { pageText } from "./adapters/adapter.js";
import { ADAPTER_ATS, adapterFor, hostAllowed } from "./adapters/index.js";
import { mapPackage } from "./map.js";
import { CONFIRMATIONS, COVER, FORMS, makePackage, sha } from "./test/fixtures.js";

describe.each(APPLY_ATS)("the %s adapter", (ats) => {
  const adapter = adapterFor(ats);

  it("maps the package onto every required field of its form", () => {
    const result = mapPackage(adapter, FORMS[ats], makePackage(ats));
    expect(result.ok).toBe(true);
  });

  it("recognizes its confirmation page", () => {
    expect(adapter.isConfirmation(CONFIRMATIONS[ats])).toBe(true);
  });

  it("does not take the application form for a confirmation", () => {
    expect(adapter.isConfirmation({ url: makePackage(ats).applyUrl, html: "<form></form>" })).toBe(
      false,
    );
  });

  it("allows its own apply URL", () => {
    expect(hostAllowed(adapter, makePackage(ats).applyUrl)).toBe(true);
  });

  it("refuses an apply URL on another host", () => {
    expect(hostAllowed(adapter, "https://apply.example.com/jobs/4001")).toBe(false);
  });

  it("reads the posting id from its own apply URL", () => {
    const pkg = makePackage(ats);
    expect(adapter.postingIdOf(new URL(pkg.applyUrl).pathname)).toBe(pkg.postingId);
  });

  it("finds no posting id in a board's front page", () => {
    expect(adapter.postingIdOf("/examplecorp")).toBe(null);
  });

  it("names a required field the package leaves empty", () => {
    const required = FORMS[ats].find((f) => f.required && f.name in makePackage(ats).fields);
    if (!required) throw new Error("fixture has no required custom field");
    const fields = { ...makePackage(ats).fields };
    delete fields[required.name];
    expect(mapPackage(adapter, FORMS[ats], makePackage(ats, { fields }))).toEqual({
      ok: false,
      error: { kind: "unmapped_required", fields: [required.name] },
    });
  });

  it("calls the form changed when the package fills a field the form no longer has", () => {
    const fields = { ...makePackage(ats).fields, question_9999: "Yes" };
    expect(mapPackage(adapter, FORMS[ats], makePackage(ats, { fields }))).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["question_9999"] },
    });
  });
});

describe("mapPackage", () => {
  const greenhouse = adapterFor("greenhouse");

  it("fills Greenhouse's standard fields from the contact block and plans the resume upload", () => {
    const result = mapPackage(greenhouse, FORMS.greenhouse, makePackage("greenhouse"));
    expect(result.ok && result.value).toEqual({
      fills: [
        { field: "first_name", value: "Ada" },
        { field: "last_name", value: "Example" },
        { field: "email", value: "ada@example.com" },
        { field: "question_1001", value: "Yes" },
        { field: "question_1002", value: "Synthetic answer for a test." },
      ],
      files: [{ field: "resume", kind: "resume" }],
    });
  });

  it("joins first and last name into Lever's one name field", () => {
    const result = mapPackage(adapterFor("lever"), FORMS.lever, makePackage("lever"));
    expect(result.ok && result.value.fills[0]).toEqual({ field: "name", value: "Ada Example" });
  });

  it("refuses a choice that is not one of the field's options", () => {
    const pkg = makePackage("greenhouse", {
      fields: { question_1001: "Maybe", question_1002: "x" },
    });
    expect(mapPackage(greenhouse, FORMS.greenhouse, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["question_1001"] },
    });
  });

  it("never lets the field map override a standard field", () => {
    const pkg = makePackage("greenhouse", {
      fields: { ...makePackage("greenhouse").fields, email: "other@example.com" },
    });
    expect(mapPackage(greenhouse, FORMS.greenhouse, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["email"] },
    });
  });

  it("plans a cover letter upload where the ATS takes one", () => {
    const pkg = makePackage("greenhouse", {
      coverLetter: { fileName: "cover.pdf", sha256: sha(COVER) },
    });
    const result = mapPackage(greenhouse, FORMS.greenhouse, pkg);
    expect(result.ok && result.value.files).toEqual([
      { field: "resume", kind: "resume" },
      { field: "cover_letter", kind: "coverLetter" },
    ]);
  });

  it("fills SmartRecruiters' standard fields and its phone only when given (NS-173)", () => {
    const sr = adapterFor("smartrecruiters");
    const pkg = makePackage("smartrecruiters", {
      contact: {
        firstName: "Ada",
        lastName: "Example",
        email: "ada@example.com",
        phone: "+1 555 0100",
      },
    });
    const result = mapPackage(sr, FORMS.smartrecruiters, pkg);
    expect(result.ok && result.value.fills).toEqual([
      { field: "firstName", value: "Ada" },
      { field: "lastName", value: "Example" },
      { field: "email", value: "ada@example.com" },
      { field: "phoneNumber", value: "+1 555 0100" },
      { field: "screening[q1]", value: "Yes" },
    ]);
  });

  it("reads a SmartRecruiters posting id with or without its title slug", () => {
    const sr = adapterFor("smartrecruiters");
    expect([
      sr.postingIdOf("/ExampleCorp/7440001234567"),
      sr.postingIdOf("/ExampleCorp/7440001234567-backend-engineer"),
      sr.postingIdOf("/ExampleCorp/backend-engineer"),
      sr.postingIdOf("/ExampleCorp/07440001234567"),
    ]).toEqual(["7440001234567", "7440001234567", null, null]);
  });

  it("doesn't take a SmartRecruiters job page whose description thanks applicants for a confirmation", () => {
    const sr = adapterFor("smartrecruiters");
    expect(
      sr.isConfirmation({
        url: "https://jobs.smartrecruiters.com/ExampleCorp/7440001234567-backend-engineer",
        html: "<html><body><p>About the role. Thank you for applying!</p><form></form></body></html>",
      }),
    ).toBe(false);
  });

  it("calls the form changed when a cover letter has nowhere to go", () => {
    const pkg = makePackage("lever", {
      coverLetter: { fileName: "cover.pdf", sha256: sha(COVER) },
    });
    expect(mapPackage(adapterFor("lever"), FORMS.lever, pkg)).toEqual({
      ok: false,
      error: { kind: "form_changed", fields: ["coverLetter"] },
    });
  });
});

describe("Greenhouse's confirmation check (NS-387)", () => {
  const gh = adapterFor("greenhouse");
  const formUrl = "https://boards.greenhouse.io/examplecorp/jobs/4001";
  const doneUrl = `${formUrl}/confirmation`;

  it("doesn't take a form page whose text thanks applicants for a confirmation", () => {
    expect(
      gh.isConfirmation({
        url: formUrl,
        html: "<html><body><p>Thank you for applying to Example Corp.</p><form></form></body></html>",
      }),
    ).toBe(false);
  });

  it("doesn't take the confirmation path when its only thanks is inside a script", () => {
    expect(
      gh.isConfirmation({
        url: doneUrl,
        html: '<html><body><script>window.msg = "Thank you for applying";</script><form></form></body></html>',
      }),
    ).toBe(false);
  });

  it("takes the confirmation path with the thanks in the page's visible text", () => {
    expect(
      gh.isConfirmation({
        url: doneUrl,
        html: "<html><body><h1>Thank you for applying.</h1></body></html>",
      }),
    ).toBe(true);
  });
});

describe("pageText (NS-387)", () => {
  it("reads a page of 100,000 unclosed script openers in well under a second", () => {
    const started = performance.now();
    pageText(`<p>Shown</p>${"<script>".repeat(100_000)}`);
    expect(performance.now() - started < 1000).toBe(true);
  });

  it("drops everything after a script opener that is never closed", () => {
    expect(pageText("<p>Shown</p><script>Thank you for applying")).toBe(" shown ");
  });

  it("finds a later script after a letter that grows when lower-cased", () => {
    expect(pageText("İ<script>x</script><script>Thank you for applying</script>")).not.toContain(
      "thank you for applying",
    );
  });

  it("doesn't take a closing tag that only starts with the element's name as its end", () => {
    expect([
      pageText("<script></script-x>Thank you for applying</script>"),
      pageText("<style></styles>Thank you for applying</style>"),
    ]).toEqual([" ", " "]);
  });

  it("drops a template nested inside another template whole", () => {
    expect(pageText("<template><template>x</template>Thank you for applying</template>")).toBe(" ");
  });

  it("drops comment text, even after a > inside the comment", () => {
    expect(pageText("<p>Shown</p><!-- a > Thank you for applying -->")).toBe(" shown ");
  });

  it("takes a script holding a comment opener as never closed, as the browser may read it", () => {
    expect(
      pageText("<script><!--<script></script>thank you for applying</script>-->"),
    ).not.toContain("thank you for applying");
  });

  it("closes an element only at HTML's own whitespace, never a vertical tab or a no-break space", () => {
    expect([
      pageText("<script></script\u000b>thank you for applying</script>"),
      pageText("<style></style\u00a0>thank you for applying</style>"),
    ]).toEqual([" ", " "]);
  });

  it("takes a template holding a script, style or comment as never closed", () => {
    expect([
      pageText("<template><script></template></script>thank you for applying</template>"),
      pageText("<template><style></template></style>thank you for applying</template>"),
      pageText("<template><!--</template>-->thank you for applying</template>"),
    ]).toEqual([" ", " ", " "]);
  });

  it("leaves out a title, an iframe's fallback and a text box's contents", () => {
    expect(
      pageText(
        "<title>Thank you for applying</title><iframe>thank you for applying</iframe>" +
          "<textarea>thank you for applying</textarea><p>Shown</p>",
      ),
    ).toBe(" shown ");
  });

  it("keeps a custom element whose name only starts like a hidden one", () => {
    expect(pageText("<template-card>Seen</template-card>")).toBe(" seen ");
  });

  it("leaves out the words inside script, style, template and noscript elements", () => {
    expect(
      pageText(
        '<p>Shown</p><script type="text/javascript">hidden one</script><style>hidden two</style>' +
          "<template><p>hidden three</p></template><NOSCRIPT>hidden four</NOSCRIPT><p>Also shown</p>",
      ),
    ).toBe(" shown also shown ");
  });
});

describe("the Gate's deterministic adapters", () => {
  it("are exactly the ATSs this gateway has an adapter for", () => {
    expect([...DETERMINISTIC_ADAPTER_ATS].sort()).toEqual([...ADAPTER_ATS].sort());
  });
});
