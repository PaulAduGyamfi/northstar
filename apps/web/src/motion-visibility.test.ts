import { afterEach, expect, it, vi } from "vitest";
import { observeMotion, watchMotion } from "./motion-visibility";

function browser() {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  const add = vi.spyOn(page, "addEventListener");
  const remove = vi.spyOn(page, "removeEventListener");
  const observe = vi.fn();
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  let notify: (changes: { target: Element; isIntersecting: boolean }[]) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observe;
      unobserve = unobserve;
      disconnect = disconnect;
      constructor(fn: typeof notify) {
        notify = fn;
      }
    },
  );
  return {
    add,
    remove,
    observe,
    unobserve,
    disconnect,
    intersect(target: Element, isIntersecting: boolean) {
      notify([{ target, isIntersecting }]);
    },
    hide(hidden: boolean) {
      page.hidden = hidden;
      page.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shares one observer, tracks the latest intersection in a hidden tab and releases it", () => {
  const b = browser();
  const one = {} as Element;
  const two = {} as Element;
  const changes: boolean[] = [];
  const stopOne = observeMotion(one, (v) => changes.push(v));
  const second = vi.fn();
  const stopTwo = observeMotion(two, second);
  expect(b.add).toHaveBeenCalledTimes(1);
  expect(b.observe).toHaveBeenCalledTimes(2);
  b.intersect(one, true);
  b.intersect(one, true);
  b.hide(true);
  b.intersect(one, false);
  b.intersect(two, true);
  b.hide(false);
  expect(changes).toEqual([false, true, false]);
  expect(second.mock.calls).toEqual([[false], [true]]);
  stopOne();
  expect(b.unobserve).toHaveBeenCalledWith(one);
  expect(b.disconnect).not.toHaveBeenCalled();
  b.intersect(one, true);
  expect(changes).toHaveLength(3);
  stopTwo();
  expect(b.disconnect).toHaveBeenCalledTimes(1);
  expect(b.remove).toHaveBeenCalledWith("visibilitychange", b.add.mock.calls[0]?.[1]);
});

it("leaves motion unstarted until first entry and pauses without replaying on re-entry", () => {
  const b = browser();
  const attrs = new Map<string, string>();
  const target = {
    hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => attrs.set(k, v),
  } as unknown as Element;
  const stop = watchMotion(target);
  b.intersect(target, false);
  expect(attrs.has("data-motion")).toBe(false);
  b.intersect(target, true);
  expect(attrs.get("data-motion")).toBe("running");
  b.intersect(target, false);
  expect(attrs.get("data-motion")).toBe("paused");
  b.intersect(target, true);
  expect(attrs.get("data-motion")).toBe("running");
  stop?.();
  const detach = watchMotion(target);
  expect(attrs.get("data-motion")).toBe("paused");
  detach?.();
});

it("keeps an element observed until its last subscriber leaves", () => {
  const b = browser();
  const el = {} as Element;
  const first = observeMotion(el, vi.fn());
  const second = vi.fn();
  const stop = observeMotion(el, second);
  first();
  b.intersect(el, true);
  expect(second.mock.calls).toEqual([[false], [true]]);
  expect(b.observe).toHaveBeenCalledTimes(1);
  expect(b.unobserve).not.toHaveBeenCalled();
  stop();
  expect(b.unobserve).toHaveBeenCalledTimes(1);
});

it("still follows tab visibility without IntersectionObserver", () => {
  const b = browser();
  vi.stubGlobal("IntersectionObserver", undefined);
  const changes: boolean[] = [];
  const stop = observeMotion({} as Element, (v) => changes.push(v));
  b.hide(true);
  b.hide(false);
  expect(changes).toEqual([true, false, true]);
  stop();
});
