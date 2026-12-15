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
      async decode() {
        if (this.src.endsWith(",Sbc")) await new Promise((r) => setTimeout(r, 900));
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture(frames?: string[]) {
  const marks: number[] = [];
  const requests: string[] = [];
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
    expiresAt: Date.now() + 12000,
    display: vi.fn(),
    status,
    pendingPicks: (points) => marks.push(points.length),
    send: async (data) => {
      max = Math.max(max, ++simultaneous);
      await new Promise((resolve) => setTimeout(resolve, 50));
      simultaneous--;
      if (failures > 0) {
        failures--;
        throw Error("connection lost");
      }
      const request = data as { action: string; ticket: string; x: number; refresh?: boolean };
      requests.push(request.action);
      if (request.action === "click") {
        if (request.ticket !== String(version)) throw Error("expired");
        if (frames && request.refresh) {
          const updated = clicks.length ? frames.shift() : undefined;
          const next = { ticket: String(++version), image: updated ?? "Xbc" };
          if (updated) return { clicked: false, changed: true, next };
          clicks.push(request.x);
          return { clicked: true, next };
        }
        clicks.push(request.x);
        return { clicked: true };
      }
      return { ticket: String(++version), image: frame };
    },
  });
  return {
    session,
    marks,
    requests,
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

it("keeps a queued tap through a failed view and checks it against the recovered frame", async () => {
  const f = fixture();
  await tick(410);
  f.fail(1);
  f.session.tap({ x: 0.5, y: 0.5 });
  await tick(800);
  expect(f.clicks).toEqual([0.5]);
  expect(f.marks.at(-1)).toBe(0);
  f.session.close();
});

it("marks rapid taps instantly and keeps an undispatched pick through an unrelated animation", async () => {
  const f = fixture(["Ybc", "Zbc"]);
  await tick(55);
  f.session.tap({ x: 0.1, y: 0.3 });
  f.session.tap({ x: 0.5, y: 0.3 });
  expect(f.marks.at(-1)).toBe(2);
  await tick(450);
  expect(f.clicks).toEqual([0.1, 0.5]);
  expect(f.marks.at(-1)).toBe(0);
  expect(f.requests.filter((r) => r === "view")).toHaveLength(1);
  f.session.close();
});
it("keeps a later pick when only an earlier target was replaced", async () => {
  const f = fixture(["Ydc"]);
  await tick(55);
  f.session.tap({ x: 0.1, y: 0.3 });
  f.session.tap({ x: 0.5, y: 0.3 });
  f.session.tap({ x: 0.85, y: 0.3 });
  await tick(450);
  expect(f.clicks).toEqual([0.1, 0.85]);
  expect(f.marks.at(-1)).toBe(0);
  f.session.close();
});
it("keeps rapid picks through a long unrelated animation", async () => {
  const f = fixture(["Sbc", ...Array<string>(8).fill("Ybc")]);
  await tick(55);
  f.session.tap({ x: 0.1, y: 0.3 });
  f.session.tap({ x: 0.5, y: 0.3 });
  f.session.tap({ x: 0.85, y: 0.3 });
  await tick(2600);
  expect(f.clicks).toEqual([0.1, 0.5, 0.85]);
  expect(f.marks.at(-1)).toBe(0);
  f.session.close();
});
it.each([{ frames: ["Ydc"] }, { frames: Array<string>(65).fill("Ybc") }])(
  "drops changed or persistently unstable targets",
  async ({ frames }) => {
    const f = fixture(frames);
    await tick(55);
    f.session.tap({ x: 0.1, y: 0.3 });
    f.session.tap({ x: 0.5, y: 0.3 });
    await tick(8300);
    expect(f.clicks).toEqual([0.1]);
    expect(f.status.mock.calls.flat().join(" ")).toMatch(/changed|waited too long/);
    expect(f.marks.at(-1)).toBe(0);
    f.session.close();
  },
);

it("does not replay a click with an uncertain result but keeps a later pick", async () => {
  const f = fixture();
  await tick(55);
  f.fail(1);
  f.session.tap({ x: 0.1, y: 0.3 });
  f.session.tap({ x: 0.5, y: 0.3 });
  await tick(1100);
  expect(f.clicks).toEqual([0.5]);
  expect(f.status).toHaveBeenCalledWith(expect.stringContaining("could not be confirmed"));
  expect(f.marks.at(-1)).toBe(0);
  f.session.close();
});
