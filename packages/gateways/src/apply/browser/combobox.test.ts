import { describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import { RECORDED, recordedPage } from "../test/recorded.js";
import {
  checkCollected,
  collectPage,
  comboShows,
  type DomDocument,
  formProblem,
  pickComboOption,
  pickForm,
} from "./collect.js";
import { createPlaywrightDriver, DriverError } from "./driver.js";
import { comboBox, doc, el, type FakeElement } from "./test/dom.js";
import { fakePage, fakeRoute } from "./test/page.js";

// NS-316: Greenhouse's current board. Fields found by id when they have no name, react-select
// comboboxes filled with one exact option, react-select's required stand-in input, and a get
// form never submitted natively. Synthetic pages and the committed recording only.

const URL_GH = "https://job-boards.greenhouse.io/examplecorp/jobs/4001";
const DONE = "https://job-boards.greenhouse.io/examplecorp/jobs/4001/confirmation";
const SUBMIT = () => el("button", { type: "submit" });
const facts = (page: DomDocument) => collectPage(null, page).facts[0];
const problemOf = (page: DomDocument) => {
  const f = facts(page);
  return f === undefined ? "no form" : formProblem(f);
};

// The recorded Greenhouse form, its stand-in input marked as react-select's `RequiredInput` marks
// it. The recording kept no tabindex or aria-hidden (only tag, type, name, id, role, required), so
// this is the recorded structure plus react-select's documented attributes, not a new recording.
function markedGreenhouse(mark: Record<string, string> = { tabindex: "-1" }): DomDocument {
  const page = recordedPage(RECORDED.greenhouse);
  const form = page.forms[0];
  if (!form) throw new Error("the recording has a form");
  for (const e of Array.from(form.elements) as FakeElement[]) {
    const bare = e.tagName === "INPUT" && !e.attrs.id && !e.attrs.name && !e.attrs.type;
    if (bare) Object.assign(e.attrs, mark);
  }
  return page;
}

describe("react-select's required stand-in input", () => {
  it.each([
    ["tabindex -1", { tabindex: "-1" }],
    ["aria-hidden", { "aria-hidden": "true" }],
  ])(
    "opens the recorded Greenhouse structure as a form when its stand-in is marked by %s",
    (_, mark) => {
      expect(problemOf(markedGreenhouse(mark))).toBeNull();
    },
  );

  it("is a name-less field when it doesn't follow a combobox", () => {
    const page = doc([
      [el("input", { id: "first_name", type: "text" }), el("input", { tabindex: "-1" }), SUBMIT()],
    ]);
    expect(problemOf(page)).toBe("unnamed_fields");
  });

  it("is a name-less field after an optional combobox, which has no stand-in", () => {
    const { input } = comboBox("country", ["Ghana"]);
    expect(problemOf(doc([[input, el("input", { tabindex: "-1" }), SUBMIT()]]))).toBe(
      "unnamed_fields",
    );
  });

  it("allows one stand-in per combobox: a second one is a name-less field", () => {
    const { input } = comboBox("question_1002", ["Yes"], { required: true });
    const stand = () => el("input", { tabindex: "-1" });
    expect(problemOf(doc([[input, stand(), stand(), SUBMIT()]]))).toBe("unnamed_fields");
  });

  it("is a name-less field when it isn't kept out of reach", () => {
    const { input } = comboBox("question_1002", ["Yes"], { required: true });
    expect(problemOf(doc([[input, el("input", {}), SUBMIT()]]))).toBe("unnamed_fields");
  });
});

describe("the 2026-12-02 recording of Greenhouse's board (NS-316)", () => {
  const recorded = () => recordedPage(RECORDED.greenhouseBoard2026);

  it("opens as a form: each required dropdown's stand-in follows it past react-select's own button", () => {
    expect(problemOf(recorded())).toBeNull();
  });

  it("reads its fields by id, its dropdowns as comboboxes, and the stand-ins as no fields", () => {
    const fields = pickForm(collectPage(null, recorded()).forms)?.fields ?? [];
    expect([
      fields.map((f) => f.name),
      fields.filter((f) => f.type === "combobox").map((f) => [f.name, f.required]),
    ]).toEqual([
      [
        "first_name",
        "last_name",
        "email",
        "country",
        "phone",
        "candidate-location",
        "resume",
        "cover_letter",
        "school--0",
        "start-year--0",
        "question_1001",
        "question_1002",
      ],
      [
        ["country", true],
        ["candidate-location", false],
        ["school--0", false],
        ["question_1002", true],
      ],
    ]);
  });

  it("reads it as a get form, so its native submit would be aborted", () => {
    expect(facts(recorded())?.getMethod).toBe(true);
  });

  it("still refuses a stand-in with anything but a type=button button between it and the dropdown", () => {
    const { input } = comboBox("question_1002", ["Yes"], { required: true });
    const page = doc([
      [
        input,
        el("input", { id: "other", type: "text" }),
        el("input", { tabindex: "-1" }),
        SUBMIT(),
      ],
    ]);
    expect(problemOf(page)).toBe("unnamed_fields");
  });

  it("lets one dropdown cover one stand-in only, even with buttons between each", () => {
    const { input } = comboBox("question_1002", ["Yes"], { required: true });
    const button = () => el("button", { type: "button" });
    const stand = () => el("input", { tabindex: "-1" });
    const page = doc([[input, button(), stand(), button(), stand(), SUBMIT()]]);
    expect(problemOf(page)).toBe("unnamed_fields");
  });

  it("still refuses a stand-in after a submit button between it and the dropdown", () => {
    const { input } = comboBox("question_1002", ["Yes"], { required: true });
    const page = doc([[input, SUBMIT(), el("input", { tabindex: "-1" })]]);
    expect(problemOf(page)).toBe("unnamed_fields");
  });
});

describe("finding a field by its id", () => {
  it("refuses a form where two controls share an id", () => {
    const page = doc([
      [
        el("input", { id: "email", type: "text" }),
        el("input", { id: "email", type: "text" }),
        SUBMIT(),
      ],
    ]);
    expect(problemOf(page)).toBe("ambiguous_ids");
  });

  it("refuses a form where a control's id is another control's name", () => {
    const page = doc([
      [el("input", { id: "email", type: "text" }), el("input", { name: "email" }), SUBMIT()],
    ]);
    expect(problemOf(page)).toBe("ambiguous_ids");
  });

  it("never finds a radio by its id: a group is tied together by its name", () => {
    const page = doc([[el("input", { id: "yes", type: "radio" }), SUBMIT()]]);
    expect(problemOf(page)).toBe("unnamed_fields");
  });

  it("refuses a page that reports a key kind other than name or id", () => {
    const reported = collectPage(null, doc([[el("input", { id: "email", type: "text" })]]));
    const bad = JSON.parse(JSON.stringify(reported));
    bad.forms[0][0].by = "class";
    expect(() => checkCollected(bad)).toThrow("the page reported a bad key kind");
  });
});

describe("picking a combobox's option in the page", () => {
  const pageWith = (labels: string[], listRole?: string) => {
    const box = comboBox("question_1002", labels, listRole ? { listRole } : {});
    return { ...box, page: doc([[box.input, SUBMIT()]], { others: [box.list, box.control] }) };
  };
  const arg = (label: string) =>
    ({ formIndex: 0, control: "question_1002", by: "id", label }) as const;

  it("clicks the one option whose text is exactly the label", () => {
    const { page, options } = pageWith(["Yes", "No"]);
    expect([pickComboOption(arg("No"), page), options.map((o) => o.clicks)]).toEqual([1, [0, 1]]);
  });

  it("clicks nothing when two options read the same", () => {
    const { page, options } = pageWith(["Yes", "Yes"]);
    expect([pickComboOption(arg("Yes"), page), options.map((o) => o.clicks)]).toEqual([2, [0, 0]]);
  });

  it("never counts an option that only contains the label", () => {
    const { page, options } = pageWith(['Create "Yes"', "Yes, but not now"]);
    expect([pickComboOption(arg("Yes"), page), options.map((o) => o.clicks)]).toEqual([0, [0, 0]]);
  });

  it("waits while the list shows no options yet", () => {
    expect(pickComboOption(arg("Yes"), pageWith([]).page)).toBe(-1);
  });

  // A place box's rows come spelled the lookup service's way (Greenhouse's city box).
  const place = "Example, Ohio, United States";
  const spellings = ["example, oh, usa", "example, ohio, oh, usa", "example, oh, united states"];

  it("clicks the one row that is the same place in another spelling, and says which words it took", () => {
    const { page, options } = pageWith(["Example Heights, OH, USA", "Example, OH, USA"]);
    expect([
      pickComboOption({ ...arg(place), spellings }, page),
      options.map((o) => o.clicks),
    ]).toEqual([{ picked: "Example, OH, USA" }, [0, 1]]);
  });

  it("prefers the row that is the label word for word over another spelling", () => {
    const { page, options } = pageWith(["Example, OH, USA", place]);
    expect([
      pickComboOption({ ...arg(place), spellings }, page),
      options.map((o) => o.clicks),
    ]).toEqual([{ picked: place }, [0, 1]]);
  });

  it("never takes a row that only contains the place, the first row, or a place without its country", () => {
    const { page, options } = pageWith(["Example, OH", "Example, OH, USA (near you)", "Example"]);
    expect([
      pickComboOption({ ...arg(place), spellings }, page),
      options.map((o) => o.clicks),
    ]).toEqual([0, [0, 0, 0]]);
  });

  it("clicks nothing when two rows are the same spelling", () => {
    const { page, options } = pageWith(["Example, OH, USA", "example, oh, usa"]);
    expect([
      pickComboOption({ ...arg(place), spellings }, page),
      options.map((o) => o.clicks),
    ]).toEqual([2, [0, 0]]);
  });

  it("matches no other spelling for a box that isn't a place box", () => {
    const { page, options } = pageWith(["Example, OH, USA"]);
    expect([pickComboOption(arg(place), page), options.map((o) => o.clicks)]).toEqual([0, [0]]);
  });

  it("refuses a list that isn't a listbox", () => {
    expect(pickComboOption(arg("Yes"), pageWith(["Yes"], "menu").page)).toBe(-1);
  });

  // The security review: a click on an "option" that is, or sits in, a control could submit the
  // form or leave the page before the driver's own checks. Such an option is never clicked.
  it.each([
    ["a submit button", () => el("button", { type: "submit", role: "option" })],
    ["an input tied to a form", () => el("input", { type: "submit", role: "option", form: "f" })],
    ["a div with a form attribute", () => el("div", { role: "option", form: "f" })],
  ])("never clicks an option that is %s", (_, make) => {
    const { page, list } = pageWith([]);
    const hostile = make();
    hostile.textContent = "No";
    list.getElementsByTagName = () => [hostile];
    expect([pickComboOption(arg("No"), page), hostile.clicks]).toEqual([-2, 0]);
  });

  it.each([
    ["a submit button", "button"],
    ["a link", "a"],
    ["a label", "label"],
  ])("never clicks an option inside %s", (_, tag) => {
    const { page, options } = pageWith(["No"]);
    const option = options[0];
    if (!option) throw new Error("an option");
    option.parentElement = el("div", {});
    option.parentElement.parentElement = el(tag, { type: "submit" });
    expect([pickComboOption(arg("No"), page), option.clicks]).toEqual([-2, 0]);
  });

  it("refuses a list whose id another element in the page also has", () => {
    const { page, list, options } = pageWith(["No"]);
    const decoy = el("div", { id: list.attrs.id ?? "", role: "listbox" });
    const all = Array.from(page.getElementsByTagName("*"));
    page.getElementsByTagName = () => [...all, decoy];
    expect([pickComboOption(arg("No"), page), options.map((o) => o.clicks)]).toEqual([-1, [0]]);
  });

  it("says whether the combobox shows exactly the label", () => {
    const { page } = pageWith(["Yes"]);
    pickComboOption(arg("Yes"), page);
    expect([comboShows(arg("Yes"), page), comboShows(arg("Ye"), page)]).toEqual([true, false]);
  });
});

describe("the driver on Greenhouse's current board", () => {
  // A form with id-only fields, one required combobox and its marked stand-in, sent by GET.
  const board = (labels: string[] = ["Yes", "No"]) => {
    const box = comboBox("question_1002", labels, { required: true });
    const page = doc(
      [
        [
          el("input", { id: "first_name", type: "text", required: "" }),
          el("input", { id: "resume", type: "file" }),
          box.input,
          el("input", { tabindex: "-1", required: "" }),
          SUBMIT(),
        ],
      ],
      { others: [box.list, box.control], formAttrs: { method: "get" } },
    );
    const fake = fakePage({
      pages: { [URL_GH]: () => page },
      afterSubmit: { url: DONE, page: () => doc([], { text: "Thank you for applying." }) },
    });
    return {
      box,
      page,
      fake,
      driver: createPlaywrightDriver({ page: fake, hosts: greenhouse.hosts }),
    };
  };
  const clicked = (fake: ReturnType<typeof fakePage>) =>
    fake.actions.filter((a) => a.action === "click").map((a) => a.selector);

  it("reads the fields by id, the combobox as its own kind", async () => {
    const { driver } = board();
    expect(await driver.open(URL_GH)).toEqual({
      kind: "form",
      url: URL_GH,
      fields: [
        { name: "first_name", type: "text", required: true, by: "id" },
        { name: "resume", type: "file", required: false, by: "id" },
        { name: "question_1002", type: "combobox", required: true, by: "id" },
      ],
    });
  });

  it("types into id-only fields by id, picks the combobox's option, uploads by id, then submits", async () => {
    const { fake, driver, box } = board();
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit(
      [
        { field: "first_name", value: "Ada" },
        { field: "question_1002", value: "No" },
      ],
      [{ field: "resume", fileName: "resume.pdf", bytes: new Uint8Array([1]) }],
    );
    const typed = fake.actions.filter((a) => a.action === "fill" || a.action === "setInputFiles");
    expect([
      after.kind,
      typed.map((a) => a.selector),
      box.options.map((o) => o.clicks),
      clicked(fake),
    ]).toEqual([
      "page",
      [
        'xpath=//form >> nth=0 >> [id="first_name"]',
        'xpath=//form >> nth=0 >> [id="question_1002"]',
        'xpath=//form >> nth=0 >> [id="resume"]',
      ],
      [0, 1],
      ['xpath=//form >> nth=0 >> button[type="submit"], input[type="submit"], button:not([type])'],
    ]);
  });

  it("types again into a Greenhouse box whose list didn't open the first time, then picks as usual", async () => {
    const { fake, driver, box } = board();
    // The page's script wasn't ready for the first keys: the list shows rows only once the box
    // has been typed into a second time.
    const rows = box.options;
    let fills = 0;
    box.list.getElementsByTagName = () => (fills >= 2 ? rows : []);
    fake.before.set("fill", () => {
      fills++;
    });
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []);
    expect([after.kind, fills, rows.map((o) => o.clicks), clicked(fake).length]).toEqual([
      "page",
      2,
      [0, 1],
      1,
    ]);
  });

  // Greenhouse's emailed code step (NS-601) on the stand-in page: eight one-character boxes in
  // `fieldset#email-verification`, on a page that stays at the form's address after a press.
  const codeBoard = (takesCode: boolean, movesOnSecondPress = false) => {
    const boxes = Array.from({ length: 8 }, (_, i) =>
      el("input", { id: `security-input-${i}`, type: "text", maxlength: "1" }),
    ) as (FakeElement & { value?: string })[];
    const set = el("fieldset", { id: "email-verification" });
    set.getElementsByTagName = () => boxes;
    const page = doc([[el("input", { id: "first_name", type: "text", required: "" }), SUBMIT()]], {
      others: [set, ...boxes],
    });
    let presses = 0;
    const fake = fakePage({
      pages: { [URL_GH]: () => page },
      // A page whose script changes its own address on the second press, boxes still shown.
      ...(movesOnSecondPress
        ? {
            onClick: () => ++presses < 2,
            afterSubmit: { url: `${URL_GH}?step=code`, page: () => page },
          }
        : {}),
    });
    // The stand-in keeps no typed value by itself: a box holds its character once it was filled.
    fake.before.set("evaluate", () => {
      if (!takesCode) return;
      for (const a of fake.actions) {
        const i = /security-input-(\d)/.exec(a.selector ?? "")?.[1];
        const box = i === undefined ? undefined : boxes[Number(i)];
        if (a.action === "fill" && box) box.value = String(a.value);
      }
    });
    return { fake, page, driver: createPlaywrightDriver({ page: fake, hosts: greenhouse.hosts }) };
  };
  const SYNTHETIC_CODE = async () => ({ reveal: () => "A1B2C3D4" });
  const pictures = (fake: ReturnType<typeof fakePage>) =>
    fake.actions.filter((a) => a.action === "screenshot" || a.action === "content").length;

  it("types the emailed code, presses once more, and keeps no picture or markup of that page", async () => {
    const { fake, driver } = codeBoard(true);
    await driver.open(URL_GH);
    const before = pictures(fake);
    const after = await driver.fillAndSubmit(
      [{ field: "first_name", value: "Ada" }],
      [],
      undefined,
      SYNTHETIC_CODE,
    );
    expect([
      after.kind === "page" ? [after.html, after.screenshotPng.length] : null,
      clicked(fake).length,
      await driver.screenshot?.(),
      pictures(fake) - before,
    ]).toEqual([["", 0], 2, null, 0]);
  });

  it("keeps no picture of a page that changed its address but still shows the code boxes", async () => {
    const { fake, driver } = codeBoard(true, true);
    await driver.open(URL_GH);
    const before = pictures(fake);
    const after = await driver.fillAndSubmit(
      [{ field: "first_name", value: "Ada" }],
      [],
      undefined,
      SYNTHETIC_CODE,
    );
    expect([
      after.kind === "page" ? [after.url, after.html, after.screenshotPng.length] : null,
      await driver.screenshot?.(),
      pictures(fake) - before,
    ]).toEqual([[`${URL_GH}?step=code`, "", 0], null, 0]);
  });

  it("keeps no picture when the boxes don't take the code, and presses only once", async () => {
    const { fake, driver } = codeBoard(false);
    await driver.open(URL_GH);
    const before = pictures(fake);
    await expect(
      driver.fillAndSubmit([{ field: "first_name", value: "Ada" }], [], undefined, SYNTHETIC_CODE),
    ).rejects.toThrow(new DriverError("the code boxes didn't take the code"));
    expect([clicked(fake).length, await driver.screenshot?.(), pictures(fake) - before]).toEqual([
      1,
      null,
      0,
    ]);
  });

  it("presses nothing more when a check appeared while the code was awaited", async () => {
    const { fake, page, driver } = codeBoard(true);
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit(
      [{ field: "first_name", value: "Ada" }],
      [],
      undefined,
      async () => {
        // The page draws a bot check during the wait for the mail.
        const all = page.getElementsByTagName("*");
        const check = el("iframe", { src: "https://geo.captcha-delivery.com/captcha/?cid=test" });
        page.getElementsByTagName = () => [...Array.from(all), check] as never;
        return { reveal: () => "A1B2C3D4" };
      },
    );
    expect([after, clicked(fake).length, await driver.screenshot?.()]).toEqual([
      { kind: "challenge", challenge: "captcha" },
      1,
      null,
    ]);
  });

  it("types nothing and presses once when no code comes, and the page is pictured as before", async () => {
    const { fake, driver } = codeBoard(true);
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit(
      [{ field: "first_name", value: "Ada" }],
      [],
      undefined,
      async () => null,
    );
    const typed = fake.actions.filter((a) => a.action === "fill").map((a) => a.selector);
    expect([
      after.kind === "page" && after.screenshotPng.length > 0,
      clicked(fake).length,
      typed.length,
    ]).toEqual([true, 1, 1]);
  });

  it("refuses a combobox whose list never shows options, and presses nothing", async () => {
    const { fake, driver } = board([]);
    await driver.open(URL_GH);
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []),
    ).rejects.toThrow(new DriverError("question_1002 showed no options"));
    expect(clicked(fake)).toEqual([]);
  });

  it("refuses a combobox whose one matching option is a submit button, and presses nothing", async () => {
    const { fake, driver, box } = board();
    await driver.open(URL_GH);
    const hostile = el("button", { type: "submit", role: "option" });
    hostile.textContent = "No";
    box.list.getElementsByTagName = () => [hostile];
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []),
    ).rejects.toThrow(new DriverError("question_1002's option isn't a plain list item"));
    expect([hostile.clicks, clicked(fake)]).toEqual([0, []]);
  });

  it("refuses a combobox with two options matching its value, and presses nothing", async () => {
    const { fake, driver } = board(["No", "No"]);
    await driver.open(URL_GH);
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []),
    ).rejects.toThrow(new DriverError("question_1002 has 2 options matching its value, not one"));
    expect(clicked(fake)).toEqual([]);
  });

  it("refuses a combobox that shows another value after the click", async () => {
    const { fake, driver, box } = board();
    await driver.open(URL_GH);
    const second = box.options[1];
    if (!second) throw new Error("two options");
    second.click = () => {
      box.control.textContent = "Yes";
    };
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []),
    ).rejects.toThrow(new DriverError("question_1002 doesn't show the picked option"));
    expect(clicked(fake)).toEqual([]);
  });

  it("refuses a combobox a script reset before submit, and presses nothing", async () => {
    const { fake, driver, box } = board();
    await driver.open(URL_GH);
    // After open, the page is read three times: the option pick, the check that it shows, then
    // the re-read just before submit. The script resets the box before that third read.
    let reads = 0;
    fake.before.set("evaluate", () => {
      reads++;
      if (reads === 3) box.control.textContent = "";
    });
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: "No" }], []),
    ).rejects.toThrow(new DriverError("question_1002 no longer shows the picked option"));
    expect(clicked(fake)).toEqual([]);
  });

  it("refuses a combobox given several values, and presses nothing", async () => {
    const { fake, driver } = board();
    await driver.open(URL_GH);
    fake.before.set("click", () => {
      throw new Error("nothing may be pressed");
    });
    await expect(
      driver.fillAndSubmit([{ field: "question_1002", value: ["Yes", "No"] }], []),
    ).rejects.toThrow(new DriverError("question_1002 takes one value"));
  });

  it("types nothing into an id that now matches two elements", async () => {
    const { page, fake, driver } = board();
    await driver.open(URL_GH);
    const form = page.forms[0];
    if (!form) throw new Error("a form");
    (form.elements as FakeElement[]).push(el("input", { id: "first_name", type: "text" }));
    await expect(driver.fillAndSubmit([{ field: "first_name", value: "Ada" }], [])).rejects.toThrow(
      new DriverError("first_name matches 2 elements, not one"),
    );
    expect(fake.actions.some((a) => a.action === "fill")).toBe(false);
  });
});

describe("a get form is never submitted natively", () => {
  const getForm = () => {
    const page = doc([[el("input", { id: "first_name", type: "text" }), SUBMIT()]], {
      formAttrs: { method: "get" },
    });
    const fake = fakePage({
      pages: { [URL_GH]: () => page },
      afterSubmit: { url: DONE, page: () => doc([], { text: "Thank you for applying." }) },
    });
    return { fake, driver: createPlaywrightDriver({ page: fake, hosts: greenhouse.hosts }) };
  };
  const nativeSubmit = `${URL_GH}?first_name=Ada`;

  it("lets an on-host navigation with a query string through before the click", async () => {
    const { fake, driver } = getForm();
    await driver.open(URL_GH);
    const { route, result } = fakeRoute(nativeSubmit, true);
    await fake.routeHandler()?.(route);
    expect(result).toEqual({ aborted: null, fellBack: true });
  });

  it("aborts a navigation carrying the answers in its query string once submit is pressed", async () => {
    const { fake, driver } = getForm();
    await driver.open(URL_GH);
    await driver.fillAndSubmit([{ field: "first_name", value: "Ada" }], []);
    const { route, result } = fakeRoute(nativeSubmit, true);
    await fake.routeHandler()?.(route);
    expect(result).toEqual({ aborted: "blockedbyclient", fellBack: false });
  });

  it("still lets the confirmation page with no query string load after the click", async () => {
    const { fake, driver } = getForm();
    await driver.open(URL_GH);
    await driver.fillAndSubmit([{ field: "first_name", value: "Ada" }], []);
    const { route, result } = fakeRoute(DONE, true);
    await fake.routeHandler()?.(route);
    expect(result).toEqual({ aborted: null, fellBack: true });
  });

  it("reads a form with no method attribute as a get form, as HTML does", () => {
    expect(facts(doc([[el("input", { name: "q" }), SUBMIT()]]))?.getMethod).toBe(true);
  });

  it("reads a post form as not a get form", () => {
    const page = doc([[el("input", { name: "q" }), SUBMIT()]], { formAttrs: { method: "POST" } });
    expect(facts(page)?.getMethod).toBe(false);
  });
});

describe("the open form keeps every NS-255 refusal", () => {
  it("still finds no form to open in a page whose combobox has neither a name nor an id", () => {
    const page = doc([[el("input", { role: "combobox", type: "text" }), SUBMIT()]]);
    // Counted as an unfillable combobox; the name-less field check comes first in formProblem.
    expect([
      facts(page)?.comboboxes,
      problemOf(page),
      pickForm(collectPage(null, page).forms),
    ]).toEqual([1, "unnamed_fields", null]);
  });

  it.each([
    ["formmethod", { formmethod: "get" }],
    ["formaction", { formaction: "/elsewhere" }],
    ["formtarget", { formtarget: "_blank" }],
    ["formenctype", { formenctype: "text/plain" }],
  ])("refuses a submit button whose %s overrides how the form is sent", (_, attrs) => {
    const page = doc([[el("input", { name: "q" }), el("button", { type: "submit", ...attrs })]], {
      formAttrs: { method: "post" },
    });
    expect(problemOf(page)).toBe("submit_overrides");
  });
});
