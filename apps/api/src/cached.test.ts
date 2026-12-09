import { describe, expect, it } from "vitest";
import { cachedFor } from "./cached.js";

describe("cachedFor", () => {
  it("reads once within its time and again after it", async () => {
    let clock = 0;
    let reads = 0;
    const get = cachedFor(
      1000,
      async () => ++reads,
      () => clock,
    );
    const first = [await get(), await get()];
    clock = 1000;
    expect([...first, await get()]).toEqual([1, 1, 2]);
  });

  it("shares one read between callers at the same moment", async () => {
    let reads = 0;
    const get = cachedFor(1000, async () => ++reads);
    expect(await Promise.all([get(), get()])).toEqual([1, 1]);
  });

  it("never keeps a failed read", async () => {
    let fail = true;
    const get = cachedFor(1000, async () => {
      if (fail) throw new Error("down");
      return "read";
    });
    await expect(get()).rejects.toThrow("down");
    fail = false;
    expect(await get()).toBe("read");
  });
});
