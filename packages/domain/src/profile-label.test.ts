import { describe, expect, it } from "vitest";
import { contactFieldOf } from "./contact-label.js";
import { answerFactual, knownWording } from "./factual-answer.js";
import { postalAddressFieldOf, postalAddressOption } from "./postal-address.js";

describe("reading profile labels", () => {
  it.each([
    ["* Given Name(s) (Required)", "firstName"],
    ["(Required) Given Name", "firstName"],
    ["First Name / Given Name", "firstName"],
    ["What is your legal first name?", "firstName"],
    ["Last Name (Surname)", "lastName"],
    ["Applicant’s family name (last name)", "lastName"],
    ["Candidate Full Name", "fullName"],
    ["Please enter your personal e-mail address *", "email"],
    ["Re-enter e-mail", "email"],
    ["Confirm your email address", "email"],
    ["Phone number (mobile) [optional]", "phone"],
  ])("recognizes the whole label %s", (label, field) => {
    expect(contactFieldOf(label)).toBe(field);
  });
  it.each([
    "First and middle name",
    "What is your preferred first name?",
    "Applicant's preferred name",
    "Referrer's primary email",
    "Please enter your contact's phone number",
    "Phone extension",
    "Previous legal name",
    "Candidate name and signature",
  ])("keeps unrelated or ambiguous fields empty for %s", (label) => {
    expect(contactFieldOf(label)).toBeNull();
  });
  it.each([
    ["Street Address 1", "addressLine1"],
    ["Address 2", "addressLine2"],
    ["City / Town", "city"],
    ["State / Province / Region", "region"],
    ["Zip Code / Postal Code", "postalCode"],
    ["Your postal / zip code", "postalCode"],
    ["Country / Region", "country"],
    ["Country of citizenship", null],
    ["Country calling code", null],
    ["Referrer’s city", null],
    ["Preferred state", null],
    ["Billing address 1", null],
  ])("checks the full postal label %s", (label, field) => {
    expect(postalAddressFieldOf(label)).toBe(field);
  });
  it("does not send an unrelated portfolio URL to a GitHub-only field", () => {
    const ask = (question: string, value: string) =>
      answerFactual(question, [{ field: "portfolio_url", value, qualifier: "" }]);
    const site = "https://example.com/portfolio";
    for (const label of ["Github", "GitHub Profile"]) {
      for (const value of [
        site,
        "https://github.com.example.com/user",
        "https://github.com/example/project",
      ]) {
        expect(ask(label, value)).toMatchObject({ status: "unanswered" });
      }
      expect(ask(label, "https://github.com/example")).toMatchObject({ status: "answered" });
    }
    expect(ask("Link to your GitHub or portfolio", site)).toMatchObject({
      status: "answered",
      answer: site,
    });
  });
  it("only accepts one exact country or region on a fixed single-choice list", () => {
    expect(
      postalAddressOption("country", "United States", "combobox", ["Canada", "UNITED STATES"]),
    ).toBe(1);
    expect(postalAddressOption("region", "NY", "radio_group", ["NY", "NJ"])).toBe(0);
    expect(
      postalAddressOption("country", "United States", "select", ["United States Virgin Islands"]),
    ).toBeNull();
    expect(postalAddressOption("region", "NY", "select", ["NY", "ny"])).toBeNull();
    expect(postalAddressOption("region", "NY", "select", ["NY", "ＮＹ"])).toBeNull();
    expect(postalAddressOption("region", "NY", "select", ["NY", "N\u0423"])).toBeNull();
    expect(postalAddressOption("region", "NY", "select", ["ＮＹ"])).toBeNull();
    expect(postalAddressOption("region", "NY", "checkbox_group", ["NY"])).toBeNull();
    expect(postalAddressOption("region", "NY", "combobox", [])).toBeNull();
    expect(postalAddressOption("city", "Example City", "select", ["Example City"])).toBeNull();
  });
  it.each([
    ["Please provide your LinkedIn URL (optional)", "linkedin_url", "https://example.com/in/test"],
    ["Website / Portfolio URL", "portfolio_url", "https://example.com/work"],
    ["Notice Period", "notice_period", "Two weeks"],
    ["What is your first available start date?", "earliest_start_date", "2028-04-02"],
    ["How did you hear about this opportunity?", "referral_source", "Job board"],
  ])("uses only the exact profile setting for %s", (label, field, value) => {
    const setting = { field, qualifier: "", value };
    const answered = answerFactual(label, [setting]);
    expect(answered).toMatchObject({ status: "answered", answer: value, setting });
    if (answered.status === "answered") {
      expect(knownWording(label, answered.canonical.id, "")).toBe(true);
      expect(knownWording(`Referrer's ${label}`, answered.canonical.id, "")).toBe(false);
    }
    expect(answerFactual(label, [])).toMatchObject({ status: "unanswered", reason: "no_setting" });
  });
});
