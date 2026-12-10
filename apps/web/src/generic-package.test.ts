import { describe, expect, it } from "vitest";
import {
  fillWords,
  GenericPackageBody,
  genericLines,
  signatureLines,
  siteLines,
  TickableBody,
  tickBody,
  tickLabel,
  tickProblem,
  tickResultWords,
} from "./generic-package";

// A synthetic any-career-site application as the API answers it.
const body: GenericPackageBody = {
  host: "careers.example.com",
  account: null,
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
  oracle: null,
};

describe("genericLines", () => {
  it("names the site on its own line, then each box in the form's order, then later pages", () => {
    expect(genericLines(body)).toEqual([
      "Job site: careers.example.com",
      "Northstar read this site's own form. Approving gives the details below to this site.",
      '"First name": your first name',
      '"Are you authorized to work in the United States?": Yes',
      "A box with no label: your resume",
      "May also be used on later pages:",
      "your email address (once)",
      "I like what you build. (up to 3 times)",
    ]);
  });

  it("says in ADR-0039's words what an account step does, naming the site", () => {
    expect([
      genericLines({ ...body, account: "create" }).slice(2, 5),
      genericLines({ ...body, account: "sign_in" })[2],
    ]).toEqual([
      [
        "Northstar will also make an account on this site, with an email address just for it.",
        "It also accepts the site's terms for job seekers.",
        "It makes a password for the account and keeps it safe. You can see it under Job site accounts.",
      ],
      "Northstar will also sign in to the account it made for you on this site.",
    ]);
  });

  it("says when the first page gets nothing, and adds no later-pages part when there is none", () => {
    expect(genericLines({ ...body, fields: [], laterPages: [] }).slice(2)).toEqual([
      "It fills nothing on the form's first page.",
    ]);
  });
});

describe("siteLines", () => {
  it("says a site that can't be shown can't be approved here", () => {
    expect(siteLines({ host: null, account: null })).toEqual([
      "Northstar can't show which job site this goes to, so it can't be approved here.",
    ]);
  });

  it("names a long host whole, so its owner at the end is never cut off", () => {
    const host = `careers.globex.com.${"a".repeat(220)}.example`;
    expect(siteLines({ host, account: null })[0]).toBe(`Job site: ${host}`);
  });
});

describe("fillWords", () => {
  it("names each contact detail and the resume, never a value", () => {
    expect(
      (["firstName", "lastName", "fullName", "email", "phone"] as const).map((field) =>
        fillWords({ from: "contact", field }),
      ),
    ).toEqual([
      "your first name",
      "your last name",
      "your full name",
      "your email address",
      "your phone number",
    ]);
    expect(fillWords({ from: "resume" })).toBe("your resume");
  });

  it("names the cover letter, never its file (NS-390)", () => {
    expect(fillWords({ from: "cover_letter" })).toBe("your cover letter");
  });
});

describe("an address part (NS-391 slice 4b)", () => {
  it("is named, never shown", () => {
    expect([
      fillWords({ from: "address", field: "addressLine1" }),
      fillWords({ from: "address", field: "postalCode" }),
    ]).toEqual(["your street address", "your ZIP code"]);
  });
});

describe("the Oracle e-signature (NS-391 slices 4b and 4c)", () => {
  it("says the last page signs the company's statement with the name Northstar types, and what else the run fills", () => {
    expect(
      genericLines({
        ...body,
        fields: [],
        laterPages: [],
        oracle: { signature: "Test Person" },
      }).slice(2),
    ).toEqual([
      "The last page asks you to sign the company's statement with your name.",
      "Approving lets Northstar sign it as: Test Person",
      "The statement's words are the company's own. You can read them on its site first.",
      "It also gives that name as your preferred name.",
      "Northstar types your street into the site's address box.",
      "The site's own address hints may see it, as when you type it yourself.",
      "It picks your phone's country code from your phone number or your country.",
      "Anything you saved on this site before goes with it, unchanged.",
      "Northstar can't add files on this site. It sends the resume the site kept for you, if any.",
      "After it sends the form, Northstar asks you to check on the site that it went through.",
      "It fills nothing on the form's first page.",
    ]);
  });

  it("shows the signature on the card itself, so Paul reads it before Approve", () => {
    expect(
      siteLines({
        host: "acme.fa.us2.oraclecloud.com",
        account: null,
        oracle: { signature: "Test Person" },
      }),
    ).toContain("Approving lets Northstar sign it as: Test Person");
  });

  it("says on the card itself that the street reaches the site's hints and where to read the statement", () => {
    const lines = siteLines({
      host: "acme.fa.us2.oraclecloud.com",
      account: null,
      oracle: { signature: "Test Person" },
    });
    expect([
      lines.includes("The site's own address hints may see it, as when you type it yourself."),
      lines.includes(
        "The statement's words are the company's own. You can read them on its site first.",
      ),
    ]).toEqual([true, true]);
  });

  it("says Northstar stops before the signature when it has no name to give", () => {
    expect(signatureLines({ signature: null })).toEqual([
      "The last page asks you to sign the company's statement with your name.",
      "Northstar stops before that page, so you sign it yourself.",
      "Northstar types your street into the site's address box.",
      "The site's own address hints may see it, as when you type it yourself.",
      "It picks your phone's country code from your phone number or your country.",
      "Anything you saved on this site before goes with it, unchanged.",
      "Northstar can't add files on this site. It sends the resume the site kept for you, if any.",
      "After it sends the form, Northstar asks you to check on the site that it went through.",
    ]);
  });

  it("says nothing about a signature for any other package", () => {
    expect(signatureLines(null)).toEqual([]);
  });
});

describe("GenericPackageBody", () => {
  it("refuses an answer that carries a contact value the API never sends", () => {
    const withValue = {
      host: "careers.example.com",
      account: null,
      fields: [{ label: "Email", required: true, fill: { from: "contact", field: "address" } }],
      laterPages: [],
      oracle: null,
    };
    expect(GenericPackageBody.safeParse(withValue).success).toBe(false);
  });
});

describe("later-page ticks (NS-162 slice 3)", () => {
  const ITEM = {
    id: "setting:needs_sponsorship:",
    question: "Will you now or in the future require visa sponsorship?",
    value: "No",
    sha: "1ea442a134b2a184bd5d40104401f2a37fbc09ccf3f4bc9da161c6099be3691d",
  };

  it("words a tickable answer as the question, then Paul's own answer", () => {
    expect(tickLabel(ITEM)).toBe(
      "Will you now or in the future require visa sponsorship? Your answer: No",
    );
  });

  it("sends each ticked value's id and the SHA-256 of the text shown, never the text", () => {
    expect(JSON.parse(tickBody("r-1", [ITEM]))).toEqual({
      requestId: "r-1",
      ticks: [{ id: ITEM.id, sha: ITEM.sha }],
    });
  });

  it("reads the API's list and refuses one without an id or a proper SHA-256", () => {
    expect([
      TickableBody.safeParse({ tickable: [ITEM] }).success,
      TickableBody.safeParse({ tickable: [{ ...ITEM, id: "" }] }).success,
      TickableBody.safeParse({ tickable: [{ ...ITEM, sha: "x" }] }).success,
    ]).toEqual([true, false, false]);
  });

  it("asks for one to twenty ticks before sending", () => {
    expect([tickProblem(0), tickProblem(1), tickProblem(20), tickProblem(21)]).toEqual([
      "Tick at least one answer first.",
      null,
      null,
      "Tick 20 answers or fewer at a time.",
    ]);
  });

  it("words each answer to a tick", () => {
    expect([
      tickResultWords(200, undefined),
      tickResultWords(409, "not_pending"),
      tickResultWords(404, "not_found"),
      tickResultWords(400, "invalid_body"),
      tickResultWords(401, undefined),
      tickResultWords(503, undefined),
    ]).toEqual([
      "Added. The application is waiting for your OK again.",
      "That application isn't waiting any more, so nothing changed.",
      "That application is gone. Reload the page.",
      "Your saved answers changed. Show the answers again and tick them again.",
      "You've been signed out. Sign in again to add answers.",
      "That didn't save. Try again.",
    ]);
  });
});
