import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/worker-loops";
import { LOOP_NAMES } from "./loops";

// Status names every loop the API can list (NS-351 slice 3): the web app's words cover exactly
// packages/domain's WORKER_LOOPS, so a new loop without words fails here, not on Paul's screen.
describe("the web's loop words match packages/domain's loops", () => {
  it("names the same loops", () => {
    expect(Object.keys(LOOP_NAMES).sort()).toEqual([...shared.WORKER_LOOPS].sort());
  });
});
