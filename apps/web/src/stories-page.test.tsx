import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StoryArea } from "../app/settings/stories/story-area";
import { StoryInterview } from "../app/settings/stories/story-interview";
import type { InterviewView } from "./stories";

// "Your stories" as it first renders (NS-324 slice 4b). Invented lines and answers only.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const base: InterviewView = {
  atom: {
    id: "a1",
    line: "Rerouted the night shift",
    employer: "Example Logistics",
    title: "Engineer",
  },
  interviewId: "i1",
  questions: [0, 1, 2, 3, 4].map((position) => ({
    position,
    question: `Terminal question ${position}`,
    required: position < 4,
    answer: position === 0 ? "Deliveries were late" : null,
  })),
  followUps: null,
  draft: null,
  stories: [],
};
const post = async () => ({ status: 200, json: {} });
const render = (view: InterviewView) =>
  renderToStaticMarkup(<StoryInterview view={view} post={post} onDone={() => {}} />);

describe("the story interview's first render", () => {
  it("shows a saved answer as text, asks the rest, and has one main button", () => {
    const html = render(base);
    expect([
      html.includes("<p>Deliveries were late</p>"),
      (html.match(/<textarea/g) ?? []).length,
      (html.match(/class="primary"/g) ?? []).length,
      html.includes("Save and draft my story"),
    ]).toEqual([true, 4, 1, true]);
  });

  it("shows a held draft with its quotes and Keep as the one main button", () => {
    const part = { text: "Deliveries were late.", quotes: ["Deliveries were late"] };
    const html = render({
      ...base,
      draft: {
        draftId: "d1",
        title: "Rerouting the night shift",
        situation: part,
        task: part,
        action: part,
        result: part,
        competencies: ["ownership"],
      },
    });
    expect([
      (html.match(/From your answer/g) ?? []).length,
      (html.match(/class="primary"/g) ?? []).length,
      html.includes("Keep this story"),
      html.includes("<textarea"),
    ]).toEqual([4, 1, true, false]);
  });

  it("says so when no line is waiting for a story", () => {
    const html = renderToStaticMarkup(<StoryArea view={{ ...base, atom: null }} />);
    expect(html.includes("No line of your resume is waiting for a story.")).toBe(true);
  });
});
