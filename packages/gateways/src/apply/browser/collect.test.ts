import { describe, expect, it } from "vitest";
import { FORMS } from "../test/fixtures.js";
import {
  type ChallengeSignals,
  COLLECT_LIMITS,
  challengeOf,
  checkCollected,
  chooseOptions,
  collectPage,
  pickForm,
  toFields,
} from "./collect.js";
import { ASHBY_PAGE, doc, el, type FakeElement, GREENHOUSE_PAGE, LEVER_PAGE } from "./test/dom.js";

// Reading an application page (NS-142) on synthetic pages in a stand-in DOM.

describe("reading a form", () => {
  it("preserves facts, types and challenges when a second reader collects choices", () => {
    const page = doc(
      [
        [
          el("select", { name: "place" }, { options: [["ca", "Canada"]] }),
          el("input", { type: "radio", name: "answer" }, { label: "Yes" }),
          el("button", { type: "submit" }),
        ],
      ],
      { others: [el("div", { class: "h-captcha" })] },
    );
    const full = checkCollected(collectPage(null, page));
    const facts = checkCollected(collectPage("facts", page));
    expect(facts).toEqual({
      ...full,
      forms: full.forms.map((form) => form.map((field) => ({ ...field, options: [] }))),
    });
    expect(challengeOf(facts.signals)).toBe("captcha");
  });

  it.each([
    ["greenhouse", GREENHOUSE_PAGE, 1],
    ["lever", LEVER_PAGE, 0],
    ["ashby", ASHBY_PAGE, 0],
  ] as const)(
    "reads the synthetic %s form into the fields the adapter expects",
    (ats, page, index) => {
      const picked = pickForm(collectPage(null, page()).forms);
      expect(picked).toEqual({ index, fields: FORMS[ats] });
    },
  );

  it("reads url, number, date and search inputs as text and leaves out buttons and passwords", () => {
    const fields = toFields([
      { tag: "input", type: "url", name: "site", by: "name", required: false, options: [] },
      { tag: "input", type: "number", name: "years", by: "name", required: true, options: [] },
      { tag: "input", type: "date", name: "start", by: "name", required: false, options: [] },
      { tag: "input", type: "search", name: "q", by: "name", required: false, options: [] },
      { tag: "input", type: "submit", name: "go", by: "name", required: false, options: [] },
      { tag: "button", type: "submit", name: "send", by: "name", required: false, options: [] },
      { tag: "input", type: "password", name: "pw", by: "name", required: false, options: [] },
    ]);
    expect(fields).toEqual([
      { name: "site", type: "text", required: false },
      { name: "years", type: "text", required: true },
      { name: "start", type: "text", required: false },
      { name: "q", type: "text", required: false },
    ]);
  });

  it("makes a radio group required when any of its inputs is", () => {
    const fields = toFields([
      { tag: "input", type: "radio", name: "r", by: "name", required: false, options: ["A"] },
      { tag: "input", type: "radio", name: "r", by: "name", required: true, options: ["B"] },
    ]);
    expect(fields).toEqual([{ name: "r", type: "radio", required: true, options: ["A", "B"] }]);
  });

  it("finds no form on a page without one", () => {
    expect(pickForm(collectPage(null, doc([])).forms)).toBe(null);
  });

  it("uses a radio's value when it has no label", () => {
    const page = doc([[el("input", { name: "r", type: "radio", value: "Yes" })]]);
    expect(collectPage(null, page).forms[0]?.[0]?.options).toEqual(["Yes"]);
  });
});

describe("challengeOf", () => {
  const none: ChallengeSignals = {
    visibleCaptcha: false,
    cloudflareInterstitial: false,
    passwordFields: 0,
    oneTimeCode: false,
    signUpWords: false,
  };

  it.each([
    ["a visible captcha", { visibleCaptcha: true }, "captcha"],
    ["Cloudflare's interstitial", { cloudflareInterstitial: true }, "captcha"],
    ["a one-time code field", { oneTimeCode: true }, "mfa"],
    ["two password fields", { passwordFields: 2 }, "account"],
    ["a password field with sign-up words", { passwordFields: 1, signUpWords: true }, "account"],
    ["one password field", { passwordFields: 1 }, "login"],
    ["sign-up words alone", { signUpWords: true }, null],
    ["nothing", {}, null],
  ] as const)("reads %s as %s", (_name, signals, expected) => {
    expect(challengeOf({ ...none, ...signals })).toBe(expected);
  });
});

describe("challenge signals from the page", () => {
  const signals = (page: ReturnType<typeof doc>) => collectPage(null, page).signals;
  it("recognizes a security code challenge without matching a job preference", () => {
    expect([
      signals(doc([[el("input", { name: "security_code" })]])).oneTimeCode,
      signals(doc([[el("input", { name: "security_coder" })]])).oneTimeCode,
    ]).toEqual([true, false]);
  });

  it("counts a visible reCAPTCHA widget but not an invisible one", () => {
    const visible = doc([], { others: [el("div", { class: "form g-recaptcha" })] });
    const invisible = doc([], {
      others: [el("div", { class: "g-recaptcha", "data-size": "invisible" })],
    });
    expect([signals(visible).visibleCaptcha, signals(invisible).visibleCaptcha]).toEqual([
      true,
      false,
    ]);
  });

  it("counts hCaptcha, Turnstile and Cloudflare's interstitial", () => {
    expect([
      signals(doc([], { others: [el("div", { class: "h-captcha" })] })).visibleCaptcha,
      signals(doc([], { others: [el("div", { class: "cf-turnstile" })] })).visibleCaptcha,
      signals(doc([], { title: "Just a moment..." })).cloudflareInterstitial,
      signals(doc([], { others: [el("form", { id: "challenge-form" })] })).cloudflareInterstitial,
    ]).toEqual([true, true, true, true]);
  });

  // #794 item 6: SmartRecruiters' one-click flow answered with a bot check from
  // captcha-delivery.com (`specs/NS-142/recorded-3.md` keeps only that host). The page below is
  // hand-written from DataDome's known block page (a frame from geo.captcha-delivery.com), not a
  // recording; replace it once one is recorded.
  it("reads DataDome's challenge frame as a captcha, so a card opens", () => {
    const blocked = doc([], {
      title: "jobs.smartrecruiters.com",
      others: [
        el("iframe", {
          src: "https://geo.captcha-delivery.com/captcha/?initialCid=test&hash=test&cid=test",
          title: "DataDome CAPTCHA",
          width: "100%",
          height: "100%",
        }),
      ],
    });
    expect(challengeOf(signals(blocked))).toBe("captcha");
  });

  it("reads a protocol-relative challenge frame on the bare host too", () => {
    const frame = el("iframe", { src: "//captcha-delivery.com/interstitial/?cid=test" });
    expect(signals(doc([], { others: [frame] })).visibleCaptcha).toBe(true);
  });

  it("matches the frame's host whatever its case, trailing dot or port, over https only", () => {
    const frame = (src: string) => doc([], { others: [el("iframe", { src })] });
    expect([
      signals(frame("https://GEO.Captcha-Delivery.com.:443/captcha/")).visibleCaptcha,
      signals(frame("http://geo.captcha-delivery.com/captcha/")).visibleCaptcha,
      signals(frame("https://captcha-delivery.com@example.com/captcha/")).visibleCaptcha,
    ]).toEqual([true, false, false]);
  });

  it("never reads DataDome's script alone as a challenge: ordinary protected pages load it", () => {
    const script = el("script", { src: "https://ct.captcha-delivery.com/c.js" });
    expect(signals(doc([], { others: [script] })).visibleCaptcha).toBe(false);
  });

  it("never reads a lookalike or unreadable frame address as DataDome's", () => {
    const frame = (src: string) => doc([], { others: [el("iframe", { src })] });
    expect([
      signals(frame("https://captcha-delivery.com.example.com/captcha/")).visibleCaptcha,
      signals(frame("https://notcaptcha-delivery.com/captcha/")).visibleCaptcha,
      signals(frame("https://example.com/?next=captcha-delivery.com")).visibleCaptcha,
      signals(frame("http://[bad")).visibleCaptcha,
    ]).toEqual([false, false, false, false]);
  });

  it("reads a visible Google reCAPTCHA challenge bframe as a captcha, ignoring hidden or anchor frames", () => {
    const bframeSrc = "https://www.google.com/recaptcha/api2/bframe?hl=en&k=test";
    const enterpriseBframeSrc =
      "https://www.recaptcha.net/recaptcha/enterprise/bframe?hl=en&k=test";
    const visibleFrame = el("iframe", { src: bframeSrc });
    const enterpriseFrame = el("iframe", { src: enterpriseBframeSrc });
    const hiddenWrapper = el("div", { style: "visibility: hidden; opacity: 0; top: -10000px" });
    const hiddenChild = { ...el("iframe", { src: bframeSrc }), parentElement: hiddenWrapper };
    const zeroOpacityChild = {
      ...el("iframe", { src: bframeSrc }),
      parentElement: el("div", { style: "opacity: 0" }),
    };
    const zeroSizeFrame = {
      ...el("iframe", { src: bframeSrc }),
      getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
    };
    const anchorFrame = el("iframe", {
      src: "https://www.google.com/recaptcha/api2/anchor?hl=en&k=test",
    });
    const lookalikeFrame = el("iframe", {
      src: "https://www.google.com.example.com/recaptcha/api2/bframe",
    });

    expect([
      signals(doc([], { others: [visibleFrame] })).visibleCaptcha,
      signals(doc([], { others: [enterpriseFrame] })).visibleCaptcha,
      signals(doc([], { others: [hiddenWrapper, hiddenChild] })).visibleCaptcha,
      signals(doc([], { others: [zeroOpacityChild] })).visibleCaptcha,
      signals(doc([], { others: [zeroSizeFrame] })).visibleCaptcha,
      signals(doc([], { others: [anchorFrame] })).visibleCaptcha,
      signals(doc([], { others: [lookalikeFrame] })).visibleCaptcha,
    ]).toEqual([true, true, false, false, false, false, false]);
  });

  // NS-467: Lever mounts an invisible hCaptcha. Its widget and frames sit hidden on the form until
  // the site decides to challenge, so only a shown hCaptcha frame, or a widget with no frame at all
  // (nothing to tell), is a challenge.
  it("reads hCaptcha as a challenge only when one of its frames is shown or it has no frame", () => {
    const frameSrc =
      "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=challenge";
    const widget = () => el("div", { class: "h-captcha" });
    const hiddenFrame = {
      ...el("iframe", { src: frameSrc }),
      parentElement: el("div", { style: "visibility: hidden" }),
    };
    const shownFrame = el("iframe", { src: frameSrc });
    const lookalike = el("iframe", { src: "https://hcaptcha.com.example.com/captcha" });
    expect([
      signals(doc([], { others: [widget(), hiddenFrame] })).visibleCaptcha,
      signals(doc([], { others: [widget(), hiddenFrame, shownFrame] })).visibleCaptcha,
      signals(doc([], { others: [shownFrame] })).visibleCaptcha,
      signals(doc([], { others: [widget()] })).visibleCaptcha,
      signals(doc([], { others: [widget(), lookalike] })).visibleCaptcha,
    ]).toEqual([false, true, true, true, true]);
  });

  it("counts only Lever's shown type=button #btn-submit reading exactly Submit application", () => {
    const button = (attrs: Record<string, string>, text: string) => ({
      ...el("button", attrs),
      textContent: ` ${text} `,
    });
    const leverSubmits = (b: FakeElement) =>
      checkCollected(collectPage(null, doc([[el("input", { name: "name" }), b]]))).facts[0]
        ?.leverSubmits;
    expect([
      leverSubmits(button({ type: "button", id: "btn-submit" }, "Submit application")),
      leverSubmits(button({ type: "button", id: "btn-submit", hidden: "" }, "Submit application")),
      leverSubmits(button({ type: "button", id: "btn-submit" }, "Submit")),
      leverSubmits(button({ type: "submit", id: "btn-submit" }, "Submit application")),
      leverSubmits(button({ type: "button", id: "submit" }, "Submit application")),
    ]).toEqual([1, 0, 0, 0, 0]);
  });
  it("finds one-time code fields by autocomplete or name, not by a word that only contains otp", () => {
    expect([
      signals(doc([[el("input", { name: "code", autocomplete: "one-time-code" })]])).oneTimeCode,
      signals(doc([[el("input", { name: "verification_code" })]])).oneTimeCode,
      signals(doc([[el("input", { name: "mfa-token" })]])).oneTimeCode,
      signals(doc([[el("input", { name: "hotpot_preference" })]])).oneTimeCode,
    ]).toEqual([true, true, true, false]);
  });

  it("counts password fields and sign-up words", () => {
    const page = doc(
      [
        [
          el("input", { name: "pw", type: "password" }),
          el("input", { name: "pw2", type: "PASSWORD" }),
        ],
      ],
      { text: "Create an account to continue" },
    );
    expect([signals(page).passwordFields, signals(page).signUpWords]).toEqual([2, true]);
  });
});

describe("chooseOptions", () => {
  it("checks exactly the labelled options and unchecks the rest", () => {
    const remote = el("input", { name: "loc", type: "checkbox" }, { label: "Remote" });
    const nyc = el(
      "input",
      { name: "loc", type: "checkbox" },
      { label: "New York", checked: true },
    );
    const other = el("input", { name: "other", type: "checkbox" }, { label: "Remote" });
    const page = doc([[remote, nyc, other]]);
    const found = chooseOptions({ formIndex: 0, name: "loc", labels: ["Remote"] }, page);
    expect([found, remote.checked, nyc.checked, other.clicks]).toEqual([1, true, false, 0]);
  });

  it("finds nothing in a form that isn't there", () => {
    expect(chooseOptions({ formIndex: 3, name: "loc", labels: ["Remote"] }, doc([]))).toBe(0);
  });
});

describe("checkCollected", () => {
  const good = () => collectPage(null, GREENHOUSE_PAGE());

  it("passes what collectPage returns through unchanged", () => {
    expect(checkCollected(good())).toEqual(good());
  });

  it.each([
    ["no result", () => null],
    [
      "a name that isn't a string",
      () => ({ ...good(), forms: [[{ ...good().forms[1]?.[0], name: 7 }]] }),
    ],
    [
      "a string over the limit",
      () => ({
        ...good(),
        forms: [[{ ...good().forms[1]?.[0], name: "x".repeat(COLLECT_LIMITS.chars + 1) }]],
      }),
    ],
    [
      "too many forms",
      () => ({ ...good(), forms: Array.from({ length: COLLECT_LIMITS.forms + 1 }, () => []) }),
    ],
    [
      "too many controls across forms",
      () => ({
        ...good(),
        forms: [
          Array.from({ length: COLLECT_LIMITS.controls }, () => good().forms[1]?.[0]),
          [good().forms[1]?.[0]],
        ],
      }),
    ],
    [
      "a flag that isn't a boolean",
      () => ({ ...good(), signals: { ...good().signals, visibleCaptcha: "no" } }),
    ],
    [
      "a negative password count",
      () => ({ ...good(), signals: { ...good().signals, passwordFields: -1 } }),
    ],
  ])("refuses %s", (_name, make) => {
    expect(() => checkCollected(make())).toThrow(/^the page reported /);
  });
});
