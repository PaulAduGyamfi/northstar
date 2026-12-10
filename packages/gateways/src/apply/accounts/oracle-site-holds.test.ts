import { describe, expect, it } from "vitest";
import { ORACLE_PHONE_LOCATOR } from "../browser/oracle-collect.js";
import { shownHolds } from "./oracle-site.js";

// Reading a typed value back (NS-391 slice 4c): exact for every box but the phone, which Oracle
// reformats as it is typed.

describe("shownHolds", () => {
  it("holds a reformatted phone with the same digits in order", () => {
    expect(shownHolds(ORACLE_PHONE_LOCATOR, "555 0100", "(555) 010-0")).toBe(true);
  });

  it("refuses a phone showing other digits, or the same digits in another order", () => {
    expect([
      shownHolds(ORACLE_PHONE_LOCATOR, "555 0100", "555 0101"),
      shownHolds(ORACLE_PHONE_LOCATOR, "555 0100", "0100 555"),
    ]).toEqual([false, false]);
  });

  it("refuses a phone showing a letter or any mark but + ( ) - . and spaces", () => {
    expect([
      shownHolds(ORACLE_PHONE_LOCATOR, "555 0100", "555 0100 x"),
      shownHolds(ORACLE_PHONE_LOCATOR, "555 0100", "555/0100"),
    ]).toEqual([false, false]);
  });

  it("refuses an empty phone, whatever was typed", () => {
    expect(shownHolds(ORACLE_PHONE_LOCATOR, "", "")).toBe(false);
  });

  it("keeps every other box exact", () => {
    expect([shownHolds("firstName", "Ada", "Ada"), shownHolds("firstName", "Ada", " Ada")]).toEqual(
      [true, false],
    );
  });
});
