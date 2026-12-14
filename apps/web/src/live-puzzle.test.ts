import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { livePuzzle } from "./live-puzzle";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = 300;
      naturalHeight = 300;
      async decode() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  let frame = "abc",
    drawn = "";
  const clicks: number[] = [];
  let version = 0;
  let failures = 0;
  let simultaneous = 0;
  let max = 0;
  const context = {
    getImageData: (x: number) => ({
      data: new Uint8ClampedArray([drawn.charCodeAt(Math.floor((x + 16) / 100))]),
    }),
    drawImage: (image: { src: string }) => {
      drawn = image.src.split(",")[1] ?? "";
    },
    canvas: { width: 300, height: 300 },
  };
  const status = vi.fn();
  const session = livePuzzle({
    canvas: { getContext: () => context } as unknown as HTMLCanvasElement,
    expiresAt: Date.now() + 8000,
    display: vi.fn(),
    status,
    send: async (data) => {
      max = Math.max(max, ++simultaneous);
      await new Promise((resolve) => setTimeout(resolve, 50));
      simultaneous--;
      if (failures > 0) {
        failures--;
        throw Error("connection lost");
      }
      const request = data as { action: string; ticket: string; x: number };
      if (request.action === "click") {
        if (request.ticket !== String(version)) throw Error("expired");
        clicks.push(request.x);
        return { clicked: true };
      }
      return { ticket: String(++version), image: frame };
    },
  });
  return {
    session,
    clicks,
    status,
    max: () => max,
    drawn: () => drawn,
    show: (s: string) => {
      frame = s;
    },
    fail: (n: number) => {
      failures = n;
    },
  };
}
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
it("keeps rapid taps during a poll, uses each fresh ticket once and shows later changes", async () => {
  const f = fixture();
  await tick(415);
  f.session.tap({ x: 0.15, y: 0.5 });
  f.session.tap({ x: 0.5, y: 0.5 });
  await tick(95);
  f.show("Xbc");
  await tick(250);
  expect(f.clicks).toEqual([0.15, 0.5]);
  expect(f.max()).toBe(1);
  f.show("new");
  await tick(500);
  expect(f.drawn()).toBe("new");
  f.session.close();
});
it("doesn't send a waiting tap to a replaced target", async () => {
  const f = fixture();
  await tick(410);
  f.session.tap({ x: 0.5, y: 0.5 });
  f.show("new");
  await tick(200);
  expect(f.clicks).toEqual([]);
  expect(f.drawn()).toBe("new");
  expect(f.status).toHaveBeenCalledWith(expect.stringContaining("changed"));
  f.session.close();
});
it("recovers from failed reads and a lost click response without replaying input", async () => {
  const f = fixture();
  f.fail(2);
  await tick(1500);
  expect(f.drawn()).toBe("abc");
  f.fail(1);
  f.session.tap({ x: 0.2, y: 0.3 });
  f.show("new");
  await tick(900);
  expect(f.drawn()).toBe("new");
  expect(f.clicks).toEqual([]);
  f.session.close();
});
it("drops queued taps and ignores a late response on close", async () => {
  const f = fixture();
  await tick(410);
  f.session.tap({ x: 0.5, y: 0.5 });
  f.show("new");
  f.session.close();
  await tick(1000);
  expect(f.clicks).toEqual([]);
  expect(f.drawn()).toBe("abc");
});
