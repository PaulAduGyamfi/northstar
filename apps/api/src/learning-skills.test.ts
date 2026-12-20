import { expect, it, vi } from "vitest";
import { topicSuggestions } from "./learning-skills.js";

it("uses rules when offline and only allows topic-supported suggestions", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce({ kind: "Ok", output: { skills: ["Drawing", "AWS"] } })
    .mockRejectedValueOnce(Error());
  expect(await topicSuggestions("academic", "Drawing in Figma", { call })).toEqual([
    "Figma",
    "Drawing",
  ]);
  expect(await topicSuggestions("module", "Excel", { call })).toEqual(["Excel"]);
  expect(await topicSuggestions("academic", "GPA 4.0", { call })).toEqual([]);
  expect(call).toHaveBeenCalledTimes(1);
  expect(await topicSuggestions("module", "Advanced Excel", { call })).toEqual(["Excel"]);
});
