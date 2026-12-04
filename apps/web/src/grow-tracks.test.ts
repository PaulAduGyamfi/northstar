import { describe, expect, it } from "vitest";
import {
  blankTrack,
  firstProblem,
  planWords,
  refusedCard,
  type StoredTrack,
  settingsBody,
  settingsForm,
  settingsSaveWords,
  trackForm,
  trackProblem,
  trackSummary,
  tracksBody,
  tracksSaveWords,
  withCardOpen,
} from "./grow-tracks";

// "Your skills and projects" (NS-324 slice 1): the form's state, checks and words. Invented
// tracks only.

const STORED: StoredTrack = {
  key: "cloud-cert",
  name: "Cloud certification",
  type: "cert",
  status: "active",
  priority: 4,
  target: "2027-02-01",
  untouchedDays: 7,
  next: { title: "Practice exam 1", minutes: 60 },
  goal: "Pass the associate exam",
  doneWhen: null,
  milestones: [{ title: "Exam booked", doneOn: null }],
};

describe("refusedCard (NS-328 slice 4i)", () => {
  it("gives the place from 0 of the card the server refused, and nothing for any other answer", () => {
    expect([
      refusedCard(400, { error: "invalid_track:2" }),
      refusedCard(400, { error: "invalid" }),
      refusedCard(200, { error: "invalid_track:2" }),
    ]).toEqual([1, null, null]);
  });
});

describe("trackSummary (NS-328 slice 4i)", () => {
  it("heads a folded card with its name and where it stands, or as new before it has a name", () => {
    expect([
      trackSummary(trackForm(STORED), 0),
      trackSummary({ ...blankTrack(), status: "paused" }, 2),
    ]).toEqual([
      "Cloud certification: Working on it now",
      "New skill or project (card 3): On hold",
    ]);
  });
});

describe("trackForm and tracksBody", () => {
  it("sends a stored track back exactly as it came", () => {
    expect(JSON.parse(tracksBody([trackForm(STORED)]))).toEqual({ tracks: [STORED] });
  });

  it("sends a new card with no key, empty boxes as nothing, and trimmed words", () => {
    const card = { ...blankTrack(), name: "  Learn Rust  " };
    expect(JSON.parse(tracksBody([card])).tracks[0]).toEqual({
      key: null,
      name: "Learn Rust",
      type: "skill",
      status: "active",
      priority: 3,
      target: null,
      untouchedDays: 7,
      next: null,
      goal: null,
      doneWhen: null,
      milestones: [],
    });
  });
});

describe("trackProblem", () => {
  const ok = trackForm(STORED);

  it("finds nothing wrong with a stored track", () => {
    expect(trackProblem(ok)).toBeNull();
  });

  it("says what to fix in plain words", () => {
    expect([
      trackProblem({ ...ok, name: " " }),
      trackProblem({ ...ok, name: "A | B" }),
      trackProblem({ ...ok, goal: "Pass\tthe exam" }),
      trackProblem({ ...ok, priority: "9" }),
      trackProblem({ ...ok, target: "2027-02-30" }),
      trackProblem({ ...ok, nextTitle: "", nextMinutes: "30" }),
      trackProblem({ ...ok, nextMinutes: "" }),
      trackProblem({ ...ok, milestones: [{ title: "", doneOn: "" }] }),
    ]).toEqual([
      "Give it a name.",
      "Please don't use the | sign.",
      "Remove the tab or line break you pasted.",
      "Pick how much it matters, from 1 to 5.",
      "Pick a real day for the goal.",
      "Say what the next step is, or clear its minutes.",
      "Say how many minutes the next step takes.",
      "Give each step a name, or remove it.",
    ]);
  });
});

describe("tracksSaveWords", () => {
  it("words each answer, naming a refused card by its place only", () => {
    expect([
      tracksSaveWords(200, { status: "set" }),
      tracksSaveWords(200, { status: "unchanged" }),
      tracksSaveWords(400, { error: "invalid_track:2" }),
      tracksSaveWords(413, { error: "too_large" }),
      tracksSaveWords(503, { error: "unavailable" }),
    ]).toEqual([
      "Saved.",
      "Nothing changed.",
      "Northstar couldn't save card 2. Check its details, then save again.",
      "This list is too long to save. Remove a few steps, then save.",
      "Northstar couldn't save this right now. Try again in a minute.",
    ]);
  });
});

describe("settings", () => {
  const SETTINGS = {
    weeklyMinutes: 480,
    wipLimit: 3,
    blockMinutes: 60,
    maintenanceMinutes: 30,
    minFocusSessions: 2,
  };

  it("shows a total set in minutes from the terminal and saves it back unchanged", () => {
    const form = settingsForm({ ...SETTINGS, weeklyMinutes: 500 });
    expect(form.weeklyMinutes).toBe("8.33");
    expect(settingsBody(form)).toEqual({
      ok: true,
      body: JSON.stringify({ ...SETTINGS, weeklyMinutes: 500 }),
    });
  });

  it("shows the week in hours and sends it back in minutes", () => {
    const form = settingsForm(SETTINGS);
    expect(form.weeklyMinutes).toBe("8");
    expect(settingsBody({ ...form, weeklyMinutes: "7.5" })).toEqual({
      ok: true,
      body: JSON.stringify({ ...SETTINGS, weeklyMinutes: 450 }),
    });
  });

  it("names the box to fix before anything is sent", () => {
    expect(settingsBody({ ...settingsForm(SETTINGS), wipLimit: "50" })).toEqual({
      ok: false,
      problem: '"Skills to focus on at once" takes a number from 1 to 10.',
    });
    expect(settingsSaveWords(400)).toBe(
      "One of these numbers is out of range. Check them, then save.",
    );
  });
});

describe("planWords", () => {
  it("says the week was planned, already planned, or needs skills first", () => {
    expect([
      planWords(200, { status: "planned" }),
      planWords(200, { status: "already" }),
      planWords(409, { error: "no_tracks" }),
    ]).toEqual([
      "Planned your week.",
      "This week is already planned.",
      "Add a skill or project first. Then Northstar can plan your week.",
    ]);
  });
});

describe("which cards are open (NS-328 slice 4i)", () => {
  it("opens and closes one card and leaves the set alone when nothing changes", () => {
    const none: ReadonlySet<number> = new Set();
    const opened = withCardOpen(none, 2, true);
    expect([
      [...opened],
      [...withCardOpen(opened, 2, false)],
      withCardOpen(opened, 2, true) === opened,
    ]).toEqual([[2], [], true]);
  });

  it("names the first card Save can't send by its place and number", () => {
    const ready = { ...blankTrack(), name: "Rust" };
    const empty = blankTrack();
    expect([firstProblem([ready, empty, empty]), firstProblem([ready])]).toEqual([
      { place: 1, words: "Card 2: Give it a name." },
      null,
    ]);
  });
});
