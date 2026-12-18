import { describe, expect, it } from "vitest";
import {
  isApprovedPlace,
  leverPickPlace,
  leverPlaceBox,
  leverPlaceSettled,
} from "./lever-place.js";

// Lever's place box (NS-494) on a stand-in DOM. Synthetic places only.

type Node = {
  tagName: string;
  textContent: string | null;
  value?: string;
  offsetParent?: unknown;
  getAttribute(name: string): string | null;
  closest?(selector: string): Node | null;
  contains?(other: Node): boolean;
  querySelectorAll?(selector: string): Node[];
};

const input = (attrs: Record<string, string>, value = ""): Node => ({
  tagName: "INPUT",
  textContent: null,
  value,
  getAttribute: (name) => attrs[name] ?? null,
});
const row = (
  words: string,
  opts: { shown?: boolean; tag?: string; wrapper?: Node } = {},
): Node => ({
  tagName: (opts.tag ?? "div").toUpperCase(),
  textContent: words,
  offsetParent: opts.shown === false ? null : {},
  getAttribute: (name) => (name === "class" ? "dropdown-location" : null),
  closest: (selector) =>
    opts.wrapper &&
    selector.split(",").some((s) => s.trim() === opts.wrapper?.tagName.toLowerCase())
      ? opts.wrapper
      : null,
  querySelectorAll: () => [],
});

function page(
  rows: Node[],
  state: { box?: string; hidden?: string; boxClass?: string; noHidden?: boolean } = {},
) {
  const box = input(
    { name: "location", type: "text", class: state.boxClass ?? "location-input" },
    state.box ?? "",
  );
  const hidden = input({ name: "selectedLocation", type: "hidden" }, state.hidden ?? "");
  const elements = state.noHidden ? [box] : [box, hidden];
  return {
    box,
    doc: {
      forms: [
        {
          elements,
          querySelectorAll: (selector: string) => (selector === ".dropdown-location" ? rows : []),
        },
      ],
    },
  };
}
const picked = (name: string) => JSON.stringify({ name, id: "0123abcd" });
// Suggestions that are not "Austin, TX": another code length or form, words after the code,
// another state, a longer place that starts or ends the same, or fewer words.
const OTHER_PLACES = [
  "Austin, TX, US",
  "Austin, TX, United States",
  "Austin, TX, USA, North",
  "Austin, TXX, USA",
  "East Austin, TX, USA",
  "Austin, MN, USA",
  "Austin",
];

describe("isApprovedPlace", () => {
  it("takes the approved words, or those words and Lever's three-letter country code", () => {
    expect(isApprovedPlace("Austin, TX", "Austin, TX")).toBe(true);
    expect(isApprovedPlace("Austin, TX", "austin,  tx, USA")).toBe(true);
  });

  it("takes no other place, however it starts or what it adds, in every copy of the rule", () => {
    for (const words of OTHER_PLACES) {
      const picked = leverPickPlace({ index: 0, value: "Austin, TX" }, page([row(words)]).doc);
      const settled = leverPlaceSettled(
        { index: 0, value: "Austin, TX" },
        page([], { box: words, hidden: JSON.stringify({ name: words }) }).doc,
      );
      expect([words, isApprovedPlace("Austin, TX", words), picked, settled]).toEqual([
        words,
        false,
        { state: "none" },
        null,
      ]);
    }
    expect(isApprovedPlace("", ", USA")).toBe(false);
    expect(leverPickPlace({ index: 0, value: "" }, page([row(", USA")]).doc)).toEqual({
      state: "none",
    });
  });
});

describe("leverPlaceBox", () => {
  it("finds Lever's location box with its hidden place field", () => {
    expect(leverPlaceBox({ index: 0 }, page([]).doc)).toBe(true);
  });

  it("finds no place box without the hidden field, the class, or the form", () => {
    expect(leverPlaceBox({ index: 0 }, page([], { noHidden: true }).doc)).toBe(false);
    expect(leverPlaceBox({ index: 0 }, page([], { boxClass: "other" }).doc)).toBe(false);
    expect(leverPlaceBox({ index: 1 }, page([]).doc)).toBe(false);
  });
});

describe("leverPickPlace", () => {
  const value = "Austin, TX";

  it("waits while no suggestion is shown", () => {
    expect(leverPickPlace({ index: 0, value }, page([]).doc)).toEqual({ state: "wait" });
    expect(
      leverPickPlace({ index: 0, value }, page([row("Austin, TX, USA", { shown: false })]).doc),
    ).toEqual({ state: "wait" });
  });

  it("picks the one row that is the approved place, wherever it sits, never the first by default", () => {
    const rows = [row("Austin, MN, USA"), row("Austin, TX, USA"), row("East Austin, TX, USA")];
    expect(leverPickPlace({ index: 0, value }, page(rows).doc)).toEqual({
      state: "match",
      index: 1,
      count: 3,
    });
  });

  it("names the row by its place among all the form's rows, hidden ones included", () => {
    const rows = [row("Austin, TX, USA", { shown: false }), row("Austin, TX, USA")];
    expect(leverPickPlace({ index: 0, value }, page(rows).doc)).toEqual({
      state: "match",
      index: 1,
      count: 2,
    });
  });

  it("picks nothing when no row is the place, or when two are", () => {
    expect(leverPickPlace({ index: 0, value }, page([row("Austin, MN, USA")]).doc)).toEqual({
      state: "none",
    });
    expect(
      leverPickPlace({ index: 0, value }, page([row("Austin, TX, USA"), row("Austin, TX")]).doc),
    ).toEqual({ state: "several" });
  });

  it("refuses a row that is or sits in something else that could be pressed", () => {
    expect(
      leverPickPlace({ index: 0, value }, page([row("Austin, TX, USA", { tag: "a" })]).doc),
    ).toEqual({ state: "bad" });
    const link: Node = { tagName: "A", textContent: "", getAttribute: () => null };
    expect(
      leverPickPlace({ index: 0, value }, page([row("Austin, TX, USA", { wrapper: link })]).doc),
    ).toEqual({ state: "bad" });
  });

  it("allows only the location question's own label around the row", () => {
    const own = page([]);
    const label: Node = {
      tagName: "LABEL",
      textContent: "",
      getAttribute: () => null,
      contains: (other) => other === own.box,
    };
    const rows = [row("Austin, TX, USA", { wrapper: label })];
    const withOwn = { forms: [{ ...own.doc.forms[0], querySelectorAll: () => rows }] };
    expect(leverPickPlace({ index: 0, value }, withOwn as never)).toMatchObject({ state: "match" });
    const other: Node = { ...label, contains: () => false };
    expect(
      leverPickPlace({ index: 0, value }, page([row("Austin, TX, USA", { wrapper: other })]).doc),
    ).toEqual({ state: "bad" });
  });
});

describe("leverPlaceSettled", () => {
  const value = "Austin, TX";

  it("gives the place once the box and the hidden field name it and the list is closed", () => {
    const { doc } = page([], { box: "Austin, TX, USA", hidden: picked("Austin, TX, USA") });
    expect(leverPlaceSettled({ index: 0, value }, doc)).toBe("Austin, TX, USA");
  });

  it("never passes typed words alone, which leave the hidden field empty", () => {
    expect(leverPlaceSettled({ index: 0, value }, page([], { box: "Austin, TX" }).doc)).toBeNull();
  });

  it("refuses a hidden field naming another place, a box holding another place, or an open list", () => {
    for (const doc of [
      page([], { box: "Austin, TX, USA", hidden: picked("Austin, MN, USA") }).doc,
      page([], { box: "Austin, MN, USA", hidden: picked("Austin, MN, USA") }).doc,
      page([], { box: "Austin, TX, USA", hidden: "not json" }).doc,
      page([row("Austin, TX, USA")], { box: "Austin, TX, USA", hidden: picked("Austin, TX, USA") })
        .doc,
    ]) {
      expect(leverPlaceSettled({ index: 0, value }, doc)).toBeNull();
    }
  });
});
