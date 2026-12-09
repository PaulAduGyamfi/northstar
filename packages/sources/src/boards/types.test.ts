import { describe, expect, it } from "vitest";
import { FetchRefused } from "../fetch.js";
import { BoardUnavailable, boardGone } from "./types.js";

// Which board read failures mean the board is gone for good (NS-357). Plain values only.

describe("boardGone", () => {
  it("names a board that answers 404 or 410, and a refusal every poll gets", () => {
    expect([
      boardGone(new BoardUnavailable("the board answered 404", 404)),
      boardGone(new BoardUnavailable("the feed answered 410", 410)),
      boardGone(new FetchRefused("the page is larger than 10 MB", "too_large")),
      boardGone(new FetchRefused("more than 5 redirects", "too_many_redirects")),
    ]).toEqual([true, true, true, true]);
  });

  it("never names a failure that may pass", () => {
    expect([
      boardGone(new BoardUnavailable("the board answered 503", 503)),
      boardGone(new BoardUnavailable("the board answered 429", 429)),
      boardGone(new BoardUnavailable("the board's response didn't have the expected shape")),
      boardGone(new FetchRefused("boards.example.com can't be found", "not_found")),
      boardGone(new TypeError("fetch failed")),
      boardGone(null),
    ]).toEqual([false, false, false, false, false, false]);
  });
});
