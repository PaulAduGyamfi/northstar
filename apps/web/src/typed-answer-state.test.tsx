import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DrawerAnswers } from "../app/peek-drawer";
import { TypedAnswerForm } from "../app/pipeline/[id]/answers/typed-answer-form";
import {
  AnswerSaveBody,
  hasPendingApproval,
  QuestionsBody,
  type WaitingQuestion,
} from "./typed-answer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const question: WaitingQuestion = {
  fieldName: "choice",
  question: "Choose a language",
  maxLength: null,
  waiting: true,
  options: ["English"],
  draft: { requestId: "00000000-0000-4000-8000-0000000000a1", text: "English" },
};
it("keeps a waiting dropdown draft editable instead of claiming it is approved", () => {
  const html = renderToStaticMarkup(
    <TypedAnswerForm applicationId="example" question={question} inline />,
  );
  expect(html).toContain("Save and use this answer");
  expect(html).toContain("<select");
  expect(html).not.toContain("Approved.");
});
const decisionId = "00000000-0000-4000-8000-0000000000b1";
const checkbox = {
  ...question,
  multiple: true,
  waiting: false,
  choiceVersion: "field-0123456789abcdef",
  confirmationVersion: "field-0123456789abcdef",
  question: "Which languages do you speak?",
  options: ["English", "French"],
} as const;

it("presents an unchecked group even when an unconfirmed draft named an option", () => {
  const input = QuestionsBody.parse({ questions: [checkbox] }).questions[0];
  if (!input) throw new Error("Missing question");
  const html = renderToStaticMarkup(
    <TypedAnswerForm applicationId="example" question={input} inline />,
  );
  expect(html).toContain("<fieldset");
  expect(html).toContain(checkbox.question);
  expect(html).toContain("only for this job");
  expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  expect(html).not.toContain("checked=");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("<textarea");
  expect(html).toMatch(/<button[^>]*disabled/);
});

it("keeps saved selections behind a disclosure without asking for another confirmation", () => {
  const html = renderToStaticMarkup(
    <TypedAnswerForm
      applicationId="example"
      inline
      question={{
        ...checkbox,
        options: [...checkbox.options],
        savedAnswer: {
          answerId: "00000000-0000-4000-8000-0000000000c1",
          fieldName: checkbox.fieldName,
          canonicalId: checkbox.confirmationVersion,
          question: checkbox.question,
          text: "English\nFrench",
        },
      }}
    />,
  );
  expect(html).toContain("<details><summary>Show saved choices for this job");
  expect(html).toContain("<li>English</li><li>French</li>");
  expect(html).not.toContain('type="checkbox"');
  expect(html).not.toContain("Save and use this answer");
});

const effectiveAt = "2026-11-28T07:03:14.789Z";
it("refreshes a page of answers only while a decision is pending", () => {
  const ready = { ...question, approval: { decisionId, effective: true, effectiveAt } };
  const pending = { ...question, approval: { decisionId, effective: false, effectiveAt } };
  expect(hasPendingApproval([question, ready])).toBe(false);
  expect(hasPendingApproval([question, pending, ready])).toBe(true);
});
function renderApproval(approval: unknown, inline: boolean) {
  const [approved] = QuestionsBody.parse({ questions: [{ ...question, approval }] }).questions;
  if (!approved) throw new Error("Missing question");
  return renderToStaticMarkup(
    <TypedAnswerForm applicationId="example" question={approved} inline={inline} />,
  );
}
it.each([false, true])(
  "only times a pending approval from its saved deadline (inline %s)",
  (inline) => {
    const pending = renderApproval({ decisionId, effective: false, effectiveAt }, inline);
    expect(pending).toContain("Approved.");
    expect(pending).toContain('role="timer"');
    expect(pending).not.toContain("waiting for your OK");
    const ready = renderApproval({ decisionId, effective: true, effectiveAt }, inline);
    expect(ready).toContain("Approved and ready");
    expect(ready).not.toContain('role="timer"');
  },
);
it.each([undefined, "invalid"])(
  "does not invent a time for an unavailable deadline",
  (deadline) => {
    const html = renderApproval({ decisionId, effective: false, effectiveAt: deadline }, true);
    expect(html).toContain("We can’t tell how much time is left to undo");
    expect(html).not.toContain('role="timer"');
  },
);
it("keeps the returned deadline on an approval", () => {
  const body = {
    status: "approved",
    requestId: question.draft?.requestId,
    decisionId,
    effective: false,
    effectiveAt,
  };
  expect(AnswerSaveBody.parse(body)).toEqual(body);
});
it("refuses unexpected success bodies", () => {
  for (const body of [{}, { status: "approved" }, { status: "ok" }, null])
    expect(AnswerSaveBody.safeParse(body).success).toBe(false);
});

it("restores a persisted confirmed answer on reload without another approval button", () => {
  const html = renderToStaticMarkup(
    <TypedAnswerForm
      applicationId="example"
      inline
      question={{
        ...question,
        savedAnswer: {
          answerId: "00000000-0000-4000-8000-0000000000c1",
          fieldName: question.fieldName,
          canonicalId: "field-0123456789abcdef",
          question: question.question,
          text: "English",
        },
      }}
    />,
  );
  expect(html).toContain("Saved for this job. Northstar can use this answer now.");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("Save and use this answer");
});

it("uses immediate job-specific confirmation in quick view, even with a pending draft", () => {
  const html = renderToStaticMarkup(
    <DrawerAnswers
      applicationId="example"
      questions={[question, { ...question, fieldName: "other", waiting: false, draft: undefined }]}
      reloadAnswers={vi.fn()}
    />,
  );
  expect(html.match(/Save and use this answer/g)).toHaveLength(2);
  expect(html).not.toContain("Save my answer");
  expect(html).toContain("Question 2 of 2");
});
