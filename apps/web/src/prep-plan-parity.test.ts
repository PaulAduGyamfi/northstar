import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/interview-prep";
import { PrepPlanBody } from "./prep-plan";

// "Show the plan" reads the planner's reason codes (NS-412): the web's copy must list exactly
// packages/domain's, so a new code fails here, not as "couldn't be read" on Paul's screen.
const blockShape = PrepPlanBody.shape.blocks.element.shape;

describe("the web's prep plan reasons match packages/domain's", () => {
  it("lists the same block reasons", () => {
    expect([...blockShape.reason.unwrap().unwrap().options].sort()).toEqual(
      [...shared.PREP_BLOCK_REASONS].sort(),
    );
  });

  it("lists the same reasons prep couldn't be placed", () => {
    expect([...PrepPlanBody.shape.missingReason.unwrap().unwrap().options].sort()).toEqual(
      [...shared.PREP_MISSING_REASONS].sort(),
    );
  });

  it("lists the same reasons the warm-up couldn't be placed", () => {
    expect([...PrepPlanBody.shape.warmUpMissingReason.unwrap().unwrap().options].sort()).toEqual(
      [...shared.WARM_UP_MISSING_REASONS].sort(),
    );
  });
});
