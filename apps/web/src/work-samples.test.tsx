import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WorkSamples } from "../app/career-dna/work-samples";
import { WorkSamplesBody } from "./work-samples";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const item = {
  id: "11111111-1111-4111-8111-111111111111",
  sample: {
    kind: "case_study",
    title: "Clinic intake",
    contribution: "Redesigned triage",
    skills: ["Training"],
    url: null,
  },
};
it("displays private work and direct milestone links as user-selected examples", () => {
  const url = "https://github.com/example/clinic/pull/23";
  const { items } = WorkSamplesBody.parse({
    items: [
      item,
      {
        id: "22222222-2222-4222-8222-222222222222",
        sample: { ...item.sample, kind: "pull", url, title: "Referral form" },
      },
    ],
  });
  const html = renderToStaticMarkup(<WorkSamples items={items} />);
  for (const expected of [
    "Add a sample",
    "Case study",
    "Training",
    "Remove Clinic intake",
    "Added by you",
    "GitHub pull request",
    url,
  ]) {
    expect(html).toContain(expected);
  }
  expect(html.match(/href=/g)).toHaveLength(1);
});
it("never renders a script link", () => {
  expect(
    WorkSamplesBody.safeParse({
      items: [{ ...item, sample: { ...item.sample, url: "javascript:alert(1)" } }],
    }).success,
  ).toBe(false);
});
