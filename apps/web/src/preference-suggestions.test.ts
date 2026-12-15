import { describe, expect, it } from "vitest";
import { initialJobForm, jobBody } from "./job-settings";
import { places } from "./preference-places";
import {
  addPreference,
  LOCATION_SUGGESTIONS,
  preferenceItems,
  preferenceProblem,
  preferenceSuggestions,
  TITLE_SUGGESTIONS,
} from "./preference-suggestions";
import { titles } from "./preference-titles";

describe("preference choices", () => {
  it("finds specialty titles from plain language, discipline names and common shorthand", () => {
    const commonTitles = (query: string) =>
      preferenceSuggestions(TITLE_SUGGESTIONS, query, []).map((item) => item.value);
    for (const query of ["engineering", "engineer"]) {
      expect(commonTitles(query).slice(0, 3)).toEqual([
        "Software Engineer",
        "AI Engineer",
        "Forward Deployed Engineer",
      ]);
    }
    for (const [query, title] of [
      ["forward deploy engineering", "Forward Deployed Engineer"],
      ["forward-deployed", "Forward Deployed Engineer"],
      ["FDE", "Forward Deployed Engineer"],
      ["artificial intelligence engineering", "AI Engineer"],
      ["AI engineering", "AI Engineer"],
      ["SWE", "Software Engineer"],
      ["machine learning", "Machine Learning Engineer"],
      ["full-stack software", "Full Stack Software Engineer"],
      ["ux design", "UX Designer"],
      ["RN", "Registered Nurse"],
    ] as const)
      expect(commonTitles(query)[0], query).toBe(title);
  });

  it("understands full state names, short forms, nicknames and punctuation", () => {
    for (const [query, place] of [
      ["Dallas, Texas", "Dallas, TX"],
      ["austin texas", "Austin, TX"],
      ["Austin,TX", "Austin, TX"],
      ["the Bronx, New York", "Bronx, NY"],
      ["bronx ny", "Bronx, NY"],
      ["los angeles california", "Los Angeles, CA"],
      ["San José, CA", "San Jose, CA"],
      ["NYC", "New York, NY"],
    ] as const)
      expect(preferenceSuggestions(LOCATION_SUGGESTIONS, query, [])[0]?.value, query).toBe(place);
  });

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

describe("the full local suggestion catalogs", () => {
  const jobs = (query: string, selected: string[] = []) =>
    preferenceSuggestions(titles, query, selected).map((choice) => choice.value);
  const locations = (query: string, selected: string[] = []) =>
    preferenceSuggestions(places, query, selected).map((choice) => choice.value);

  it("offers individual jobs from all major occupational groups and accepts industry shorthand", () => {
    for (const title of [
      "Regional Sales Manager",
      "Forensic Accountant",
      "Data Scientist",
      "Aerospace Engineer",
      "Marine Biologist",
      "School Counselor",
      "Tax Attorney",
      "Special Education Teacher",
      "Graphic Designer",
      "Pediatric Cardiologist",
      "Veterinary Assistant",
      "Firefighter",
      "Pastry Chef",
      "Groundskeeper",
      "Personal Trainer",
      "Real Estate Agent",
      "Bookkeeper",
      "Agronomist",
      "Solar Photovoltaic Installer",
      "Aircraft Mechanic",
      "Underwater Welder",
      "Air Traffic Controller",
      "Military Pilot",
    ])
      expect(jobs(title)[0], title).toBe(title);
    expect(jobs("engineering").slice(0, 3)).toEqual([
      "Software Engineer",
      "AI Engineer",
      "Forward Deployed Engineer",
    ]);
    expect(jobs("forward deploy engineering")[0]).toBe("Forward Deployed Engineer");
    expect(jobs("AI engineering")[0]).toBe("AI Engineer");
    expect(jobs("software engineering")[0]).toBe("Software Engineer");
    expect(jobs("nursing")).toContain("ICU Nurse");
    expect(jobs("nurse")[0]).toBe("Registered Nurse");
    expect(jobs("nurse", ["registered   NURSE"])).not.toContain("Registered Nurse");
    expect(jobs("ai")).not.toContain("Aircraft Mechanic");
  });

  it("ranks major cities first and matches local places, states, boroughs and countries", () => {
    expect(locations("Texas").slice(0, 5)).toEqual([
      "Texas",
      "Houston, TX",
      "San Antonio, TX",
      "Dallas, TX",
      "Austin, TX",
    ]);
    expect(locations("CA").slice(0, 4)).toEqual([
      "Los Angeles, CA",
      "San Diego, CA",
      "San Jose, CA",
      "San Francisco, CA",
    ]);
    expect(locations("California").slice(0, 3)).toEqual([
      "California",
      "Los Angeles, CA",
      "San Diego, CA",
    ]);
    expect(locations("Portland").slice(0, 2)).toEqual(["Portland, OR", "Portland, ME"]);
    expect(locations("Mountain View CA")).not.toContain("Mountain View, NC");
    expect(locations("India").slice(0, 3)).toEqual(["India", "Mumbai, India", "Delhi, India"]);
    expect(locations("Bangalore")[0]).toBe("Bengaluru, India");
    for (const [query, label] of [
      ["Dallas Texas", "Dallas, TX"],
      ["Austin, TX", "Austin, TX"],
      ["Bronx, New York", "Bronx, NY"],
      ["Staten Island NY", "Staten Island, NY"],
      ["palo alto california", "Palo Alto, CA"],
      ["el segundo ca", "El Segundo, CA"],
      ["la canada flintridge ca", "La Cañada Flintridge, CA"],
      ["st louis missouri", "St. Louis, MO"],
      ["king of prussia pa", "King of Prussia, PA"],
      ["sao paulo brazil", "São Paulo, Brazil"],
      ["london on", "London, Ontario"],
      ["toronto canada", "Toronto, Ontario"],
      ["Vancouver BC", "Vancouver, British Columbia"],
      ["sydney new south wales", "Sydney, NSW"],
    ] as const)
      expect(locations(query)[0], query).toBe(label);
    expect(locations("dallas texas", ["DALLAS, TX"])).not.toContain("Dallas, TX");
    expect(locations("remote")).toEqual([]);
  });

  it("only offers distinct options that fit in a single preference", () => {
    for (const catalog of [titles, places]) {
      expect(new Set(catalog.map(({ key }) => key)).size).toBe(catalog.length);
      expect(catalog.filter(({ item }) => preferenceProblem(item.value, []) !== null)).toEqual([]);
    }
  });
});
