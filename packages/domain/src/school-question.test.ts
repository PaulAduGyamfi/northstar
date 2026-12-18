import { describe, expect, it } from "vitest";
import { asksLatestSchool, latestSchool, schoolOption } from "./school-question.js";

// The school question (NS-497). Synthetic schools only.

const row = (school: string, startMonth: string | null, endMonth: string | null) => ({
  school,
  startMonth,
  endMonth,
});

describe("latestSchool", () => {
  it("gives the only school, or the one surely later than every other", () => {
    expect([
      latestSchool([
        row("University 1", "2012-09", "2016-05"),
        row("University 2", "2020-09", null),
      ]),
      latestSchool([
        row("University 1", "2016-09", "2018-05"),
        row("University 2", "2012-09", "2016-05"),
      ]),
      latestSchool([row("University 1", null, null)]),
    ]).toEqual(["University 2", "University 1", "University 1"]);
  });

  it("gives nothing when the profile doesn't say which school is newest", () => {
    expect([
      latestSchool([]),
      latestSchool([row("University 1", "2020-09", null), row("University 2", "2021-09", null)]),
      latestSchool([row("University 1", null, "2016-05"), row("University 2", null, "2016-05")]),
      latestSchool([row("University 1", "2012-09", "2016-05"), row("University 2", null, null)]),
      // No end date is "not stated", not "attending now".
      latestSchool([
        row("University 1", "2008-09", null),
        row("University 2", "2012-09", "2016-05"),
      ]),
      // A year alone can't be ordered within that year.
      latestSchool([row("University 1", null, "2016"), row("University 2", null, "2016-05")]),
    ]).toEqual([null, null, null, null, null, null]);
  });
});

describe("asksLatestSchool", () => {
  it.each([
    'Which university are you currently attending or did you last attend? Please select "Other (School Not Listed)" if your school is not listed.',
    "Which university are you currently attending or did you last attend?",
    "What school do you currently attend or did you last attend? *",
    "What college/university did you most recently attend?",
    "What is the name of the school you currently attend or last attended?",
    "Current or most recent university",
    "Most recent school attended",
  ])("reads %j as the school question", (label) => {
    expect(asksLatestSchool(label)).toBe(true);
  });

  it.each([
    "Which university did you not attend?",
    "Which university are you currently attending, and what is your GPA?",
    "Which high school did you last attend?",
    "Which university did your manager last attend?",
    "Which university did you last attend? Please do not select Other.",
    "Which university did you last attend? Do not answer if your school is not listed.",
    // A Cyrillic о in "school".
    "Most recent schоol",
    "Which university are you currently attending?",
    "What school do you currently attend?",
    "Current university",
    "Most recent institution",
    "Do you attend university?",
    "School",
  ])("never reads %j as the school question", (label) => {
    expect(asksLatestSchool(label)).toBe(false);
  });
});

describe("schoolOption", () => {
  it("picks the one option naming the school, spelling aside", () => {
    expect([
      schoolOption("Example University, Springfield", "select", [
        "Example University",
        "Example University - Springfield",
        "Other (School Not Listed)",
      ]),
      schoolOption("University of Arts & Design", "radio_group", [
        "The University of Arts and Design",
      ]),
    ]).toEqual([1, 0]);
  });

  it("picks nothing for no match, two matches, or a field taking several", () => {
    const listed = ["Example University", "Other (School Not Listed)"];
    expect([
      schoolOption("Lakeview College", "select", listed),
      schoolOption("Example", "select", listed),
      schoolOption("Example University", "select", [...listed, "example university"]),
      schoolOption("Example University", "checkbox_group", listed),
    ]).toEqual([null, null, null, null]);
  });
});
