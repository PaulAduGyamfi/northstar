import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/unbuilt-switches";
import { NOT_BUILT } from "./system";

// The Status page and `pnpm beta:check` leave out the same switches (NS-313): the web app's list
// is a copy of packages/domain's, which the worker's check uses. A change to one without the other
// fails here.
describe("the web's unbuilt switches match packages/domain's (NS-313)", () => {
  it("lists the same switches", () => {
    expect([...NOT_BUILT].sort()).toEqual([...shared.NOT_BUILT_SWITCHES].sort());
  });
});
