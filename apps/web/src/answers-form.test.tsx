import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AnswersForm } from "../app/settings/answers/answer-form";
import { MAIN_QUESTIONS, OTHER_QUESTIONS } from "./answers";

// The page's one form (NS-314): every question in one form, with one Save at the end, each
// single question starting from its saved answer. Synthetic answers only.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const html = () =>
  renderToStaticMarkup(
    <AnswersForm
      main={MAIN_QUESTIONS}
      other={OTHER_QUESTIONS}
      stored={[
        { field: "current_location", qualifier: "", value: "Springfield" },
        { field: "work_authorization", qualifier: "United States", value: "yes" },
      ]}
    />,
  );

describe("the answers page's one form (NS-314)", () => {
  it("holds every question in one form with one Save button", () => {
    const page = html();
    expect([
      page.match(/<form/g)?.length,
      page.match(/<button/g)?.length,
      page.match(/<fieldset class="answer"/g)?.length,
    ]).toEqual([1, 1, MAIN_QUESTIONS.length + OTHER_QUESTIONS.length]);
    expect(page).toContain('<button type="submit" class="primary">Save</button>');
  });

  it("starts a single question from its saved answer and lists keyed ones", () => {
    const page = html();
    expect(page).toContain('value="Springfield"');
    expect(page).toContain("<li>United States: Yes</li>");
  });

  it("says under the location question to write a place the way job sites list it", () => {
    expect(html()).toContain(
      '<h3 id="answer-current_location-question">Where do you live now?</h3><p class="muted">Write it the way job sites list places, such as: Springfield, Ohio, United States.</p>',
    );
  });
});
