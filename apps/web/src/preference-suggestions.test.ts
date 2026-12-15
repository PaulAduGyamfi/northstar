import { describe, expect, it } from "vitest";
import { initialJobForm, jobBody } from "./job-settings";
import {
  addPreference,
  LOCATION_SUGGESTIONS,
  preferenceItems,
  preferenceProblem,
  preferenceSuggestions,
  TITLE_SUGGESTIONS,
} from "./preference-suggestions";

describe("preference choices", () => {
  it("offers roles beyond engineering without selecting any by default", () => {
    for (const role of [
      "Registered Nurse",
      "Teacher",
      "Accountant",
      "Plumber",
      "Chef",
      "Paralegal",
      "Graphic Designer",
      "Agronomist",
    ]) {
      expect(
        preferenceSuggestions(TITLE_SUGGESTIONS, role, []).map((item) => item.value),
      ).toContain(role);
    }
    expect(preferenceSuggestions(TITLE_SUGGESTIONS, "", [])).toEqual([]);
  });
  it("searches industry words and omits selected titles ignoring spaces and case", () => {
    expect(
      preferenceSuggestions(TITLE_SUGGESTIONS, "health nurse", []).map((item) => item.value),
    ).toEqual(["Registered Nurse"]);
    expect(preferenceSuggestions(TITLE_SUGGESTIONS, "nurse", ["registered   nurse"])).toEqual([]);
  });
  it("ranks title text ahead of category matches", () => {
    const found = preferenceSuggestions(TITLE_SUGGESTIONS, "engineer", []);
    expect(found.slice(0, 4).every((item) => item.value.includes("Engineer"))).toBe(true);
  });
  it("accepts custom professions and international places without changing punctuation or accents", () => {
    expect(addPreference([], "  Conservateur de musée  ")).toEqual(["Conservateur de musée"]);
    expect(addPreference([], "São Paulo, Brasil")).toEqual(["São Paulo, Brasil"]);
    expect(addPreference(["Research  Fellow"], "research fellow")).toEqual(["Research  Fellow"]);
  });
  it("distinguishes same-name cities without adding a country or workplace choice", () => {
    const places = preferenceSuggestions(LOCATION_SUGGESTIONS, "portland", []).map(
      (item) => item.value,
    );
    expect(places).toEqual(["Portland, OR", "Portland, ME"]);
    expect(preferenceSuggestions(LOCATION_SUGGESTIONS, "remote", [])).toEqual([]);
  });
  it("rejects oversized or control-bearing choices and permits a duplicate at the limit", () => {
    const selected = Array.from({ length: 50 }, (_, i) => `Role ${i}`);
    expect(preferenceProblem("Role 51", selected)).toBe("You can add up to 50 choices.");
    expect(preferenceProblem("Role 1", selected)).toBeNull();
    for (const value of ["-", "", "A\nB", "x".repeat(101)])
      expect(preferenceProblem(value, [])).not.toBeNull();
  });
  it("roundtrips existing selected strings and separate workplace values without broadening", () => {
    const values = {
      titles: ["Registered Nurse"],
      locations: ["Portland, OR"],
      seniority: [],
      remote: ["hybrid" as const],
      compFloor: null,
      compTarget: null,
      currency: "USD",
      dealbreakers: [],
    };
    const form = initialJobForm(values);
    expect(preferenceItems(form.locations)).toEqual(["Portland, OR"]);
    expect(JSON.parse(jobBody(form))).toMatchObject({
      titles: values.titles,
      locations: values.locations,
      remote: values.remote,
    });
  });
});
