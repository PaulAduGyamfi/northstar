import { describe, expect, it, vi } from "vitest";
import type { VerificationPort, WaitResult } from "./accounts/verification.js";
import { adapterFor } from "./adapters/index.js";
import { codeStepFilled, codeStepShown, isBoxCode } from "./browser/greenhouse-code.js";
import type { FormDriver, PageState } from "./driver.js";
import { CODE_WAIT_MS, drive, formEmailCode, GREENHOUSE_CODE_SENDERS } from "./submit.js";
import { APPLY_URLS, CONFIRMATIONS, FORMS, makePackage, RESUME } from "./test/fixtures.js";

// Greenhouse's emailed security code after the press (Paul's decision, 2026-12-20). Fakes only:
// no mail, browser or site. The code in these tests is synthetic.
const CANDIDATE = "33333333-3333-4333-8333-333333333333";
const held = (code: string) => ({ reveal: () => code, toString: () => "[redacted]" });

function fakePort(waited: (windowId: string) => WaitResult, openOk = true) {
  const calls: unknown[] = [];
  const port: VerificationPort = {
    open: async (candidateId, request) => {
      calls.push(["open", candidateId, request]);
      return openOk ? { ok: true, windowId: "w1" } : { ok: false, reason: "paused" };
    },
    wait: async (candidateId, windowId) => {
      calls.push(["wait", candidateId, windowId]);
      return waited(windowId);
    },
    close: async (candidateId, windowId) => {
      calls.push(["close", candidateId, windowId]);
    },
  };
  return { port, calls };
}
const greenhouse = adapterFor("greenhouse");
if (!greenhouse) throw new Error("no greenhouse adapter");

describe("the mail window for a form's emailed code", () => {
  it("opens a submit window for the board, from Greenhouse's own mail domain, code only", async () => {
    const { port, calls } = fakePort(() => ({ status: "closed", windowId: "w1" }));
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    expect(await code?.open()).toBe(true);
    expect(calls).toEqual([
      [
        "open",
        CANDIDATE,
        {
          tenant: "examplecorp",
          ats: "greenhouse",
          purpose: "submit",
          senderDomains: GREENHOUSE_CODE_SENDERS,
          linkHosts: [],
          ttlMs: CODE_WAIT_MS - 10_000,
        },
      ],
    ]);
  });

  it("hands over only one clean code from that window", async () => {
    const { port } = fakePort((windowId) => ({
      status: "verified",
      windowId,
      kind: "code",
      secret: held("AB12CD34"),
    }));
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    expect((await code?.wait())?.reveal()).toBe("AB12CD34");
  });

  it.each<WaitResult>([
    { status: "verified", windowId: "w1", kind: "link", secret: held("https://example.com/v") },
    { status: "needs_human", windowId: "w1", reason: "ambiguous_content" },
    { status: "resend", windowId: "w1" },
    { status: "closed", windowId: "w1" },
    { status: "unavailable", windowId: "w1", reason: "paused" },
  ])("hands over nothing when the wait answers $status", async (answer) => {
    const { port } = fakePort(() => answer);
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    expect(await code?.wait()).toBeNull();
  });

  it("ends its window when no code will be typed, so it can't overlap the next send's", async () => {
    const { port, calls } = fakePort(() => ({ status: "resend", windowId: "w1" }));
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    await code?.wait();
    expect(calls.slice(1)).toEqual([
      ["wait", CANDIDATE, "w1"],
      ["close", CANDIDATE, "w1"],
    ]);
  });

  it("leaves the window to the catcher once a code was handed over", async () => {
    const { port, calls } = fakePort((windowId) => ({
      status: "verified",
      windowId,
      kind: "code",
      secret: held("AB12CD34"),
    }));
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    await code?.wait();
    expect(calls.map((c) => (c as unknown[])[0])).toEqual(["open", "wait"]);
  });

  it("still hands over nothing when ending the window fails", async () => {
    const port: VerificationPort = {
      open: async () => ({ ok: true, windowId: "w1" }),
      wait: async () => ({ status: "closed", windowId: "w1" }),
      close: async () => {
        throw new Error("store down");
      },
    };
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    expect(await code?.wait()).toBeNull();
  });

  it("ends its window when the wait itself fails, and still reports that failure", async () => {
    const closed: string[] = [];
    const port: VerificationPort = {
      open: async () => ({ ok: true, windowId: "w1" }),
      wait: async () => {
        throw new Error("mail down");
      },
      close: async (_candidateId, windowId) => {
        closed.push(windowId);
      },
    };
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    await code?.open();
    await expect(code?.wait()).rejects.toThrow(new Error("mail down"));
    expect(closed).toEqual(["w1"]);
  });

  it("stops waiting after three minutes, so a late code is never typed", async () => {
    vi.useFakeTimers();
    try {
      const port: VerificationPort = {
        open: async () => ({ ok: true, windowId: "w1" }),
        wait: () => new Promise(() => {}), // mail that never comes
      };
      const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
      await code?.open();
      const waited = code?.wait();
      await vi.advanceTimersByTimeAsync(CODE_WAIT_MS);
      expect(await waited).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("never waits when the window couldn't open", async () => {
    const { port, calls } = fakePort(() => ({ status: "closed", windowId: "w1" }), false);
    const code = formEmailCode(port, CANDIDATE, greenhouse, APPLY_URLS.greenhouse);
    expect(await code?.open()).toBe(false);
    expect(await code?.wait()).toBeNull();
    expect(calls.map((c) => (c as unknown[])[0])).toEqual(["open"]);
  });

  it("is nothing without the port, for another site, or for an address that names no board", () => {
    const { port } = fakePort(() => ({ status: "closed", windowId: "w1" }));
    const lever = adapterFor("lever");
    if (!lever) throw new Error("no lever adapter");
    expect(formEmailCode(undefined, CANDIDATE, greenhouse, APPLY_URLS.greenhouse)).toBeUndefined();
    expect(formEmailCode(port, CANDIDATE, lever, APPLY_URLS.lever)).toBeUndefined();
    expect(
      formEmailCode(port, CANDIDATE, greenhouse, "https://boards.greenhouse.io/"),
    ).toBeUndefined();
  });
});

describe("driving a send with a mail window", () => {
  const pkg = makePackage("greenhouse");
  const confirmed: PageState = {
    kind: "page",
    ...CONFIRMATIONS.greenhouse,
    screenshotPng: new Uint8Array([137, 80, 78, 71]),
  };
  function fakeDriver(order: string[], ask: boolean): FormDriver {
    return {
      open: async () => ({ kind: "form", url: APPLY_URLS.greenhouse, fields: FORMS.greenhouse }),
      fillAndSubmit: async (_fills, _uploads, beforeClick, emailCode) => {
        await beforeClick?.();
        order.push("click");
        if (ask) order.push(`code:${(await emailCode?.())?.reveal() ?? "none"}`);
        return confirmed;
      },
      close: async () => {},
    };
  }
  const run = (order: string[], ask: boolean, open: () => Promise<boolean>) =>
    drive(
      fakeDriver(order, ask),
      greenhouse,
      pkg,
      RESUME,
      null,
      [],
      () => {},
      async () => {
        order.push("press recorded");
      },
      {
        open: async () => {
          order.push("window");
          return open();
        },
        wait: async () => {
          order.push("wait");
          return held("AB12CD34");
        },
      },
    );

  it("opens the window after the press is recorded and before the click, then waits only if asked", async () => {
    const order: string[] = [];
    await run(order, true, async () => true);
    expect(order).toEqual(["press recorded", "window", "click", "wait", "code:AB12CD34"]);
    const quiet: string[] = [];
    await run(quiet, false, async () => true);
    expect(quiet).toEqual(["press recorded", "window", "click"]);
  });

  it("still sends, and never waits for a code, when the window can't open or its open throws", async () => {
    const closed: string[] = [];
    await run(closed, true, async () => false);
    expect(closed).toEqual(["press recorded", "window", "click", "code:none"]);
    const broken: string[] = [];
    await run(broken, true, async () => {
      throw new TypeError("reads down");
    });
    expect(broken).toEqual(["press recorded", "window", "click", "code:none"]);
  });
});

describe("reading Greenhouse's code step in the page", () => {
  type El = {
    tagName: string;
    attrs: Record<string, string>;
    value?: string;
    children: El[];
  };
  const el = (tagName: string, attrs: Record<string, string>, children: El[] = []): El => ({
    tagName,
    attrs,
    children,
  });
  const view = (e: El): unknown => ({
    tagName: e.tagName,
    value: e.value,
    getAttribute: (n: string) => e.attrs[n] ?? null,
    getElementsByTagName: (tag: string) => under(e, tag),
  });
  const flat = (e: El): El[] => [e, ...e.children.flatMap(flat)];
  const under = (root: El, tag: string) =>
    root.children
      .flatMap(flat)
      .filter((c) => tag === "*" || c.tagName === tag)
      .map(view);
  const doc = (root: El) =>
    ({ getElementsByTagName: (tag: string) => under(root, tag) }) as unknown as Parameters<
      typeof codeStepFilled
    >[1];
  const boxes = (values: string[], change?: (box: El, i: number) => void) =>
    values.map((value, i) => {
      const box = el("input", { id: `security-input-${i}`, type: "text", maxlength: "1" });
      box.value = value;
      change?.(box, i);
      return box;
    });
  const page = (inputs: El[], extra: El[] = []) =>
    doc(el("body", {}, [el("fieldset", { id: "email-verification" }, inputs), ...extra]));
  const EMPTY = Array.from({ length: 8 }, () => "");

  it("counts the filled boxes of the recorded step, never their values", () => {
    expect(codeStepFilled(null, page(boxes(EMPTY)))).toBe(0);
    expect(codeStepFilled(null, page(boxes([..."AB12CD34"])))).toBe(8);
    expect(codeStepFilled(null, page(boxes(["A", "B", "", "", "", "", "", ""])))).toBe(2);
  });

  it("is no code step when the page has none, two, or one in another shape", () => {
    expect(codeStepFilled(null, doc(el("body", {}, [])))).toBe(-1);
    // The looser read, asked before a picture is kept: any part of the step counts as shown.
    expect([
      codeStepShown(null, doc(el("body", {}, []))),
      codeStepShown(null, page(boxes(EMPTY))),
      codeStepShown(null, doc(el("body", {}, [el("input", { id: "security-input-5" })]))),
    ]).toEqual([false, true, true]);
    expect(
      codeStepFilled(
        null,
        page(boxes(EMPTY), [el("fieldset", { id: "email-verification" }, boxes(EMPTY))]),
      ),
    ).toBe(-1);
    expect(codeStepFilled(null, page(boxes(EMPTY.slice(1))))).toBe(-1);
    expect(
      codeStepFilled(
        null,
        page(
          boxes(EMPTY, (box, i) => {
            if (i === 3) box.attrs.type = "password";
          }),
        ),
      ),
    ).toBe(-1);
    expect(
      codeStepFilled(
        null,
        page(
          boxes(EMPTY, (box, i) => {
            if (i === 3) box.attrs.maxlength = "40";
          }),
        ),
      ),
    ).toBe(-1);
    // A box's id borne by another element too: a decoy can't stand in for it.
    expect(
      codeStepFilled(null, page(boxes(EMPTY), [el("input", { id: "security-input-2" })])),
    ).toBe(-1);
  });

  it("takes only eight letters or digits as a code for the boxes", () => {
    expect(["AB12CD34", "ab12cd34", "12345678"].map(isBoxCode)).toEqual([true, true, true]);
    expect(["AB12CD3", "AB12CD345", "AB12 D34", "AB12-D34", ""].map(isBoxCode)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
