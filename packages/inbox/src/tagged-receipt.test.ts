import { describe, expect, it } from "vitest";
import { matchesTaggedReceipt } from "./tagged-receipt.js";

const expected = {
  gmailMessageId: "a1",
  tag: "abcdef",
  company: "Example Corp",
  title: "Finance Manager",
};
const mail = {
  id: "a1",
  threadId: "a2",
  senderDomain: "ashbyhq.com",
  from: "jobs@example.com",
  subject: "Thanks for applying to Example Corp!",
  deliveredTo: "test+ns-abcdef@example.com",
  authenticationResults: null,
  receivedAt: new Date(0),
  body: "We received your application.",
};

describe("an authenticated application tag and a receipt", () => {
  it.each(["example-corp", "examplecorp"])("matches a board slug %s", (company) => {
    expect(matchesTaggedReceipt(mail, { ...expected, company })).toBe(true);
  });
  it.each([
    "You’re In! Thanks For Applying To Example Corp",
    "Thank you for Applying to Example Corp",
    "Thanks for your interest in Example Corp!",
    "Thanks for applying to Example Corp!",
    "Confirmation- Your Finance Manager Application with Example Corp",
    "Thanks for applying to work with Example Corp!",
    "Your application to Example Corp has been received",
  ])("accepts %s", (subject) => {
    expect(
      matchesTaggedReceipt(
        {
          ...mail,
          subject,
          body: "Hi, thank you so much for applying to the Finance Manager role — we'll review your application soon.",
        },
        expected,
      ),
    ).toBe(true);
  });
  it.each([
    "Thanks for applying to Example Corp. We received your application for the Finance Manager role.",
    "Thanks for applying for the Finance Manager role at Example Corp!",
    "We just received your application for Finance Manager, and we're excited!",
    "We received your application for the Finance Manager.",
    "We can't wait to review your application for Finance Manager.",
  ])("accepts a matching role in the body %s", (body) => {
    expect(matchesTaggedReceipt({ ...mail, body }, expected)).toBe(true);
  });
  it.each([
    { body: "Your application for Accountant has been received." },
    { body: "Thank you for applying for Accountant at Example Corp." },
    { body: "We haven’t received your application." },
    { body: "We couldn't submit your application. Please try again." },
    { body: "Please complete the application to submit it." },
    { body: "We received your application for Finance Manager at Another Corp." },
    { body: "Thank you for applying for the Accountant opening." },
    { body: "You haven't submitted your application yet. Click here to submit your application." },
    { body: "Your application is still in draft. Please sign in to submit your application." },
    { body: "Thanks for applying to Example Corp! Your application is still in draft." },
    { body: "Thank you for applying. We haven't received your application." },
    { body: "" },
    { body: "We received your application for Accountant." },
    { body: "We received your application for Finance Manager II." },
    { body: "We did not receive your application." },
    { body: "Your application has not yet been submitted. Please click the link to submit it." },
    { body: "Please verify your account." },
    { id: "b2" },
    { deliveredTo: "test+ns-fedcba@example.com" },
    { labelIds: ["TRASH"] },
    { subject: "Thanks for applying to Another Corp" },
    { subject: "Thanks for your interest in Example Corp!" },
    { subject: "Confirmation- Your Accountant Application with Example Corp" },
    { subject: "Verification code" },
    { body: "Your verification code is 123456" },
    { body: "Thank you for applying for the Accountant role at Example Corp" },
    { body: "Unfortunately, we are moving forward with other candidates." },
    { body: "Please finish your application." },
  ])("leaves ambiguous or conflicting mail alone %j", (over) => {
    expect(matchesTaggedReceipt({ ...mail, ...over }, expected)).toBe(false);
  });
});
