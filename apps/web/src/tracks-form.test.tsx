import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TracksForm } from "../app/grow/tracks/tracks-form";
import type { StoredTrack } from "./grow-tracks";

// "Your skills and projects" folded (NS-328 slice 4i): each card behind its name. Invented tracks.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const track = (key: string, name: string): StoredTrack => ({
  key,
  name,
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

describe("the skills and projects form, folded", () => {
  const html = renderToStaticMarkup(
    <TracksForm tracks={[track("rust", "Learn Rust"), track("talk", "Give a talk")]} />,
  );

  it("shows each card folded behind its name and status, with one main button", () => {
    expect([
      html.match(/<details class="card fold track-card">/g)?.length,
      html.includes("<summary>Learn Rust: Working on it now</summary>"),
      html.includes("<summary>Give a talk: Working on it now</summary>"),
      html.match(/class="primary"/g)?.length,
    ]).toEqual([2, true, true, 1]);
  });

  it("leaves the checks to Northstar, so a folded card's problem is never stopped silently", () => {
    expect(/^<form noValidate=""/.test(html)).toBe(true);
  });

  it("asks how much it matters and when to remind in plain words", () => {
    expect([
      html.includes("How much it matters, from 1 to 5 (5 matters most)"),
      html.includes("Remind me after this many days without working on it"),
    ]).toEqual([true, true]);
  });
});
