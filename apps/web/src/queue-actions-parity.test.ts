import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/application-status";
import { IN_QUEUE } from "./queue-actions";

// The buttons show for the same statuses the server accepts (NS-405 slice 2): the web app's list
// is a copy of packages/domain's. A change to one without the other fails here.
describe("the web's in-queue statuses match packages/domain's (NS-405)", () => {
  it("lists the same statuses", () => {
    expect([...IN_QUEUE].sort()).toEqual([...shared.IN_QUEUE].sort());
  });
});
