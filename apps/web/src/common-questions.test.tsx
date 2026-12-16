import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TypedAnswerForm } from "../app/pipeline/[id]/answers/typed-answer-form";
import { CommonQuestionCard } from "../app/pipeline/common-questions";
import { CommonQuestionsBody, commonResult, saveCommonAnswer } from "./common-questions";
import { QuestionsBody } from "./typed-answer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const jobs = [
  { applicationId: "40000000-0000-4000-8000-000000000001", company: "Acme", jobTitle: "Designer" },
  {
    applicationId: "40000000-0000-4000-8000-000000000002",
    company: "Example",
    jobTitle: "Developer",
  },
];
const question = {
  id: "scope-1",
  question: "Would you move for this role?",
  options: ["Yes", "No"],
  scope: "Willing to move",
  hint: "Tell us if you would move.",
  jobs,
};
it("shows only shared questions and links to the actual jobs", () => {
  const { items } = CommonQuestionsBody.parse({
    items: [{ ...question, id: "one", jobs: jobs.slice(0, 1) }, question],
  });
  expect(items).toEqual([question]);
  const html = renderToStaticMarkup(
    <CommonQuestionCard item={question} onSaved={vi.fn()} reload={vi.fn()} />,
  );
  for (const job of jobs) expect(html).toContain(`href="/pipeline/${job.applicationId}"`);
  expect(html).toContain(question.question);
  expect(html).toContain(question.hint);
  expect(html).toContain("Remember");
  expect(html).not.toContain("checked=");
  expect(html).toMatch(/<button[^>]*disabled/);
});
it("defaults to this job alone, and never offers bulk reuse on a draft or a multiple choice field", () => {
  const render = (extra: object) => {
    const [q] = QuestionsBody.parse({
      questions: [
        {
          ...question,
          fieldName: "a",
          maxLength: null,
          waiting: false,
          reuse: { id: question.id, scope: question.scope, count: 2 },
          ...extra,
        },
      ],
    }).questions;
    if (!q) throw new Error("Missing question");
    return renderToStaticMarkup(<TypedAnswerForm inline applicationId="example" question={q} />);
  };
  expect(render({})).toContain("Save and use this answer");
  expect(render({})).toContain("Remember");
  expect(render({})).not.toContain("checked=");
  expect(render({ multiple: true })).not.toContain("Remember");
  expect(render({ reuse: { count: 0 } })).not.toContain("Remember");
  expect(render({ reuse: { count: 0 } })).toContain("Save and use this answer");
  expect(render({ draft: { text: "Yes", requestId: "draft" } })).not.toContain("Remember");
});
it("sends the reviewed group version and explicit consent only, never job IDs or answers in the URL", async () => {
  const post = vi.fn(async () => Response.json({ saved: true, matched: 2, started: 1 }));
  const result = await saveCommonAnswer("opaque", "No", post);
  expect(post).toHaveBeenCalledWith(
    "/api/applications/common-answer",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ id: "opaque", text: "No", remember: true }),
    }),
  );
  expect(result).toEqual({ kind: "saved", matched: 2, started: 1 });
  expect(commonResult({ matched: 2, started: 1 })).toContain("1 of 2");
});
it("does not claim success on lost or inconsistent responses", async () => {
  for (const reply of [
    async () => Response.json({ saved: true, matched: 1, started: 2 }),
    async () => Response.json({ ok: true }),
    async () => {
      throw new Error("lost");
    },
  ]) {
    expect((await saveCommonAnswer("opaque", "No", reply)).kind).toBe("unknown");
  }
  expect(
    (await saveCommonAnswer("opaque", "No", async () => new Response(null, { status: 409 }))).kind,
  ).toBe("changed");
});

it("reports delayed pickup and remaining answers without implying a submission", async () => {
  const outcome = await saveCommonAnswer("opaque", "No", async () =>
    Response.json({ saved: true, matched: 2, started: 0, stillWaiting: 1 }),
  );
  expect(outcome.kind).toBe("saved");
  if (outcome.kind !== "saved") return;
  expect(commonResult(outcome)).toContain("1 job still needs answers");
  expect(commonResult(outcome)).toContain("check again");
  expect(commonResult({ matched: 2, started: 2 })).not.toContain("still needs");
  expect(commonResult({ matched: 2, started: 2, stillWaiting: 0 })).not.toContain("sent");
  expect(
    (
      await saveCommonAnswer("opaque", "No", async () =>
        Response.json({ saved: true, matched: 2, started: 2, stillWaiting: 3 }),
      )
    ).kind,
  ).toBe("unknown");
});
