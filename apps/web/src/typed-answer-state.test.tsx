import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TypedAnswerForm } from "../app/pipeline/[id]/answers/typed-answer-form";
import { AnswerSaveBody, type WaitingQuestion } from "./typed-answer";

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
it("distinguishes a saved approval in its undo window from an effective answer", () => {
  const render = (effective: boolean) =>
    renderToStaticMarkup(
      <TypedAnswerForm
        applicationId="example"
        question={{
          ...question,
          approval: { decisionId: "00000000-0000-4000-8000-0000000000b1", effective },
        }}
        inline
      />,
    );
  expect(render(false)).toContain("two minutes to undo");
  expect(render(true)).toContain("Approved and ready");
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
