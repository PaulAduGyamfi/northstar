import { describe, expect, it } from "vitest";
import {
  blankPosition,
  factsBody,
  factsSaveWords,
  pickMonth,
  positionForm,
  positionProblem,
  type StoredPosition,
} from "./facts-settings";

// "Your past jobs" (NS-324 slice 2b): the form's state, checks and words. Invented employers only.

const NOW_JOB: StoredPosition = {
  employer: "Initech",
  title: "Senior Engineer",
  start: "2021-03-01",
  end: null,
};
const OLD_JOB: StoredPosition = {
  employer: "Globex",
  title: "Engineer",
  start: "2018-06",
  end: "2021-02",
};

describe("positionForm and factsBody", () => {
  it("sends stored jobs back exactly as they came, a current one with no end", () => {
    expect(JSON.parse(factsBody([positionForm(NOW_JOB), positionForm(OLD_JOB)]))).toEqual({
      positions: [NOW_JOB, OLD_JOB],
    });
  });

  it("keeps a stored day until a different month is picked", () => {
    expect([pickMonth("2021-03-01", "2021-03"), pickMonth("2021-03-01", "2021-04")]).toEqual([
      "2021-03-01",
      "2021-04",
    ]);
  });
});

describe("positionProblem", () => {
  const ok = positionForm(OLD_JOB);

  it("finds nothing wrong with stored jobs", () => {
    expect([positionProblem(ok), positionProblem(positionForm(NOW_JOB))]).toEqual([null, null]);
  });

  it("says what to fix in plain words", () => {
    expect([
      positionProblem(blankPosition()),
      positionProblem({ ...ok, employer: "A | B" }),
      positionProblem({ ...ok, title: "Engineer\nBoss" }),
      positionProblem({ ...ok, employer: "#1 Company" }),
      positionProblem({ ...ok, title: " " }),
      positionProblem({ ...ok, start: "" }),
      positionProblem({ ...ok, end: "" }),
      positionProblem({ ...ok, end: "2017-01" }),
    ]).toEqual([
      "Say who you worked for.",
      "Please don't use the | sign.",
      "Remove the tab or line break you pasted.",
      "Start the company name with a letter or number.",
      "Say what your job title was.",
      "Pick the month you started.",
      "Pick the month you left, or tick that you still work there.",
      "The month you left is before the start.",
    ]);
  });
});

describe("factsSaveWords", () => {
  it("words each answer, naming a refused job by its place only", () => {
    expect([
      factsSaveWords(200, { status: "set" }),
      factsSaveWords(200, { status: "unchanged" }),
      factsSaveWords(400, { error: "invalid_position:2" }),
      factsSaveWords(503, { error: "unavailable" }),
    ]).toEqual([
      "Saved.",
      "Nothing changed.",
      "Northstar couldn't save job 2. Check its details, then save again.",
      "Northstar couldn't save this right now. Try again in a minute.",
    ]);
  });
});
