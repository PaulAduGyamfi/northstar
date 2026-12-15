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
