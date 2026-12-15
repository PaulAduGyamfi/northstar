import { expect, it } from "vitest";
import { alertCards, trustedAlert } from "./linkedin.js";
import { ALERT_SENDER } from "./prefilter.js";

const base = {
  id: "a",
  threadId: "t",
  from: `LinkedIn Job Alerts <${ALERT_SENDER}>`,
  senderDomain: "linkedin.com",
  subject: "",
  authenticationResults: "mx.google.com; dmarc=pass header.from=linkedin.com",
  deliveredTo: "reader@example.com",
  receivedAt: new Date(),
};
it("requires the authenticated alert sender and delivery to this mailbox", () => {
  expect(trustedAlert(base, "reader@example.com")).toBe(true);
  for (const patch of [
    { authenticationResults: null },
    { authenticationResults: "mx.google.com; dmarc=pass header.from=evil.example.com" },
    { from: "Other <other@example.com>" },
    { deliveredTo: "other@example.com" },
    { labelIds: ["SPAM"] },
    { labelIds: ["SENT"] },
  ]) {
    expect(trustedAlert({ ...base, ...patch }, "reader@example.com")).toBe(false);
  }
});
const card =
  "Software Engineer\nGlobex\nNew York, NY\nFast growing\nView job: https://www.linkedin.com/comm/jobs/view/123456?tracking=private";
it("reads the first card and subsequent cards, stripping tracking and badges", () => {
  const second = card
    .replace("123456", "987654")
    .replace("/comm/", "/")
    .replace("Fast growing", "Top applicant\nApply with resume & profile");
  expect(
    alertCards(
      [`Hi there,\nAn alert for your search.\n${card}`, second, card]
        .join("\n----------\n")
        .replaceAll("\n", "\r\n"),
    ),
  ).toEqual(
    ["123456", "987654"].map((postingId) => ({
      postingId,
      title: "Software Engineer",
      company: "Globex",
      location: "New York, NY",
    })),
  );
});
it("refuses unrelated links, incomplete fields and unrecognized layouts", () => {
  for (const body of [
    card.replace(".com/", ".com.example.com/"),
    card.replace("123456", "abc"),
    card.replace("Globex\n", ""),
    card.replace("Fast growing", "Unknown new field"),
  ])
    expect(alertCards(body)).toEqual([]);
});

it("recognizes a hiring badge on the first and last card, including stacked badges and a footer", () => {
  const lead = card.replace("Fast growing", "\nThis company is actively hiring");
  const last = lead.replace("123456", "654321").replace("View job:", "Easy Apply\n\nView job:");
  const body = [
    "Hi Reader,",
    "Here are the latest matches for your search.",
    "",
    lead,
    "",
    "------------------------",
    "",
    last,
    "",
    "Manage alerts",
  ]
    .join("\n")
    .replaceAll("\n", "\r\n");
  expect(alertCards(body).map((c) => c.postingId)).toEqual(["123456", "654321"]);
});

it("checks signed alert mail with multiple DKIM results and a folded DMARC pass", () => {
  const mail = {
    ...base,
    authenticationResults:
      "mx.google.com;\r\n dkim=pass header.i=@maild.linkedin.com header.s=a;\r\n dkim=pass header.i=@linkedin.com header.s=b;\r\n dmarc=pass (p=REJECT) header.from=linkedin.com",
  };
  expect(trustedAlert(mail, "reader@example.com")).toBe(true);
  expect(
    trustedAlert(
      { ...mail, from: ALERT_SENDER.replace("jobalerts", "jobs") },
      "reader@example.com",
    ),
  ).toBe(false);
});

it("accepts Gmail's quoted DKIM signature prefix only, while still requiring a verified sender", () => {
  const verified =
    'mx.google.com; dkim=pass header.i=@linkedin.com header.s=a header.b="a0+/ZzT5"; spf=pass';
  const check = (authenticationResults: string) =>
    trustedAlert({ ...base, authenticationResults }, "reader@example.com");
  expect(check(verified)).toBe(true);
  for (const invalid of [
    verified.replace("linkedin.com", "evil.example.com"),
    verified.replace("dkim=pass", "dkim=fail"),
    verified.replace("a0+/ZzT5", "too-long-value"),
    verified.replace("a0+/ZzT5", "dkim=pass header.d=linkedin.com"),
    verified.replace("header.b=", "smtp.mailfrom="),
    verified.replace("mx.google.com", "mx.example.com"),
    `${verified} smtp.mailfrom="x;dkim=pass header.d=linkedin.com"@example.com`,
  ])
    expect(check(invalid)).toBe(false);
});

it("strips only bounded connection counts, including after another badge", () => {
  for (const count of ["1 connection", "3 connections", "9 connections", "123 connections"]) {
    expect(alertCards(card.replace("Fast growing", `Fast growing\n${count}`))).toEqual(
      alertCards(card),
    );
  }
  for (const unknown of [
    "connections",
    "1 connections",
    "1234567 connections",
    "3 connections at this company",
  ]) {
    expect(alertCards(card.replace("Fast growing", unknown))).toEqual([]);
  }
});
