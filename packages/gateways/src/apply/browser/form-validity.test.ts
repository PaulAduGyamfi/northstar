import { describe, expect, it } from "vitest";
import { invalidKinds, MAX_INVALID_CODES } from "./form-validity.js";

describe("the form's own check, as codes", () => {
  it("keeps each distinct kind and reason once, sorted", () => {
    expect(
      invalidKinds(["text.valueMissing", "checkbox.valueMissing", "checkbox.valueMissing"]),
    ).toEqual(["checkbox.valueMissing", "text.valueMissing"]);
  });

  it("reads an unknown kind or reason as other, never as the page wrote it", () => {
    expect(invalidKinds(["secret-name.valueMissing", "text.<b>", "x"])).toEqual([
      "other.other",
      "other.valueMissing",
      "text.other",
    ]);
  });

  it("answers an empty list for a form that passes", () => {
    expect(invalidKinds([])).toEqual([]);
  });

  it("doesn't trust an answer that isn't a list of codes", () => {
    for (const bad of [null, "text.valueMissing", [1], [{}], ["a.b.c"]])
      expect(invalidKinds(bad)).toBeNull();
  });

  it("keeps at most a few codes", () => {
    const many = ["text", "email", "tel", "url", "number", "date", "checkbox", "radio", "file"];
    expect(invalidKinds(many.map((kind) => `${kind}.valueMissing`))).toHaveLength(
      MAX_INVALID_CODES,
    );
  });
});
