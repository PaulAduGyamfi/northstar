import { describe, expect, it } from "vitest";
import {
  type ByHandValues,
  byHandEntries,
  byHandTarget,
  fillByLabel,
  type LabelDocument,
  type LabelElement,
  type LabelFieldset,
  looksLikeValues,
} from "./by-hand.js";

// The by-hand fill (NS-402, ADR-0048) on plain objects: no browser, no network. Invented details.

const HERE = "https://www.google.com/about/careers/applications/apply/1";
const AT = { host: "www.google.com", pathPrefix: "/about/careers/applications" };

type Fake = LabelElement & { events: string[] };

function field(
  label: string,
  over: Partial<LabelElement> = {},
  attrs: Record<string, string> = {},
): Fake {
  const events: string[] = [];
  return {
    tagName: "INPUT",
    type: "text",
    value: "",
    offsetParent: {},
    labels: label ? [{ textContent: label }] : [],
    getAttribute: (name) => attrs[name] ?? null,
    dispatchEvent: (e: Event) => {
      events.push(e.type);
      return true;
    },
    events,
    ...over,
  };
}

function page(
  els: Fake[],
  opts: { href?: string; ids?: Record<string, string>; sets?: LabelFieldset[] } = {},
): [LabelDocument, (d: LabelDocument) => ArrayLike<LabelFieldset>] {
  const doc: LabelDocument = {
    querySelectorAll: () => els,
    getElementById: (id) =>
      opts.ids?.[id] !== undefined ? { textContent: opts.ids[id] ?? null } : null,
    location: { href: opts.href ?? HERE },
  };
  return [doc, () => opts.sets ?? []];
}

const fill = async (entries: { label: string; value: string }[], els: Fake[], o = {}) => {
  const [doc, sets] = page(els, o);
  return fillByLabel(entries, AT, doc, sets);
};

describe("fillByLabel", () => {
  it("fills a text box whose label equals a sent label, ignoring case, spaces and a required mark", async () => {
    const email = field("  Email   Address * ");
    const result = await fill([{ label: "Email address", value: "jo@example.com" }], [email]);
    expect([result, email.value, email.events]).toEqual([
      { filled: 1, skipped: 0 },
      "jo@example.com",
      ["input", "change"],
    ]);
  });

  it("leaves a field whose label is only near a sent label", async () => {
    const el = field("Work email address");
    await fill([{ label: "Email address", value: "jo@example.com" }], [el]);
    expect(el.value).toBe("");
  });

  it("reads aria-labelledby, then aria-label, never a placeholder", async () => {
    const by = field("", {}, { "aria-labelledby": "q1" });
    const aria = field("", {}, { "aria-label": "Phone" });
    const placeholder = field("", {}, { placeholder: "Email" });
    fill(
      [
        { label: "Do you need sponsorship?", value: "No" },
        { label: "Phone", value: "555-0100" },
        { label: "Email", value: "jo@example.com" },
      ],
      [by, aria, placeholder],
      { ids: { q1: "Do you need sponsorship?" } },
    );
    expect([by.value, aria.value, placeholder.value]).toEqual(["No", "555-0100", ""]);
  });

  it.each([
    ["a password box", { type: "password" }],
    ["a file input", { type: "file" }],
    ["a hidden input", { type: "hidden" }],
    ["a checkbox", { type: "checkbox" }],
    ["a submit button", { type: "submit" }],
    ["a disabled box", { disabled: true }],
    ["a box laid out nowhere", { offsetParent: null }],
  ] as const)("never fills %s", async (_name, over) => {
    const el = field("Email", over);
    await fill([{ label: "Email", value: "jo@example.com" }], [el]);
    expect(el.value).toBe("");
  });

  it("keeps what is already typed in a box", async () => {
    const el = field("Email", { value: "own@example.com" });
    const result = await fill([{ label: "Email", value: "jo@example.com" }], [el]);
    expect([el.value, result]).toEqual(["own@example.com", { filled: 0, skipped: 1 }]);
  });

  it("fills nothing for a label sent with two different values", async () => {
    const el = field("Name");
    const result = await fill(
      [
        { label: "Name", value: "Jo Example" },
        { label: "name", value: "Someone Else" },
      ],
      [el],
    );
    expect([el.value, result]).toEqual(["", { filled: 0, skipped: 1 }]);
  });

  it("picks the one list option equal to the value", async () => {
    const options = [
      { value: "", text: "Select…", selected: true },
      { value: "y", text: "Yes", selected: false },
      { value: "n", text: "No", selected: false },
    ];
    const el = field("Do you need sponsorship?", { tagName: "SELECT", type: "", options });
    // A list still on its empty option.
    el.value = "";
    await fill([{ label: "Do you need sponsorship?", value: "No" }], [el]);
    expect(options.map((o) => o.selected)).toEqual([false, false, true]);
  });

  it("keeps a list whose choice was already made", async () => {
    const options = [
      { value: "", text: "Select…", selected: false },
      { value: "y", text: "Yes", selected: true },
      { value: "n", text: "No", selected: false },
    ];
    const el = field("Do you need sponsorship?", { tagName: "SELECT", type: "", options });
    el.value = "y";
    await fill([{ label: "Do you need sponsorship?", value: "No" }], [el]);
    expect(options.map((o) => o.selected)).toEqual([false, true, false]);
  });

  it("never fills a box only a pixel wide", async () => {
    const el = field("Email", { getBoundingClientRect: () => ({ width: 1, height: 1 }) });
    await fill([{ label: "Email", value: "jo@example.com" }], [el]);
    expect(el.value).toBe("");
  });

  it("checks the one radio whose label equals the value under its fieldset's legend", async () => {
    const yes = field("Yes", { type: "radio", checked: false });
    const no = field("No", { type: "radio", checked: false });
    const set: LabelFieldset = {
      querySelector: () => ({ textContent: "Do you need sponsorship?" }),
      querySelectorAll: () => [yes, no],
    };
    const result = await fill([{ label: "Do you need sponsorship?", value: "No" }], [], {
      sets: [set],
    });
    expect([yes.checked, no.checked, result.filled]).toEqual([false, true, 1]);
  });

  it("touches nothing when the page moved off the careers path", async () => {
    const el = field("Email");
    const result = await fill([{ label: "Email", value: "jo@example.com" }], [el], {
      href: "https://www.google.com/search?q=x",
    });
    expect([el.value, result]).toEqual(["", { filled: 0, skipped: 0, moved: true }]);
  });

  it("touches nothing on another host", async () => {
    const el = field("Email");
    await fill([{ label: "Email", value: "jo@example.com" }], [el], {
      href: "https://evil.example.com/about/careers/applications/x",
    });
    expect(el.value).toBe("");
  });
});

describe("byHandEntries", () => {
  const values: ByHandValues = {
    applicationId: "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e",
    site: "google",
    contact: { firstName: "Jo", lastName: "Example", email: "jo@example.com", phone: null },
    answers: [{ label: "Do you need sponsorship?", value: "No" }],
  };

  it("puts the contact under its fixed labels, without a phone when none is stored, then the answers", () => {
    const entries = byHandEntries(values);
    expect([
      entries.find((e) => e.label === "First name")?.value,
      entries.find((e) => e.label === "Full name")?.value,
      entries.some((e) => e.label === "Phone"),
      entries.at(-1),
    ]).toEqual(["Jo", "Jo Example", false, { label: "Do you need sponsorship?", value: "No" }]);
  });
});

describe("byHandTarget", () => {
  it("holds Google to its careers path and Deloitte to its host", () => {
    expect([
      byHandTarget("https://www.google.com/about/careers/applications/jobs/results/1/"),
      byHandTarget("https://apply.deloitte.com/careers/JobDetail/1"),
      byHandTarget("https://www.google.com/search?q=jobs"),
    ]).toEqual([AT, { host: "apply.deloitte.com", pathPrefix: "" }, null]);
  });
});

describe("byHandTarget on Apple's job site (NS-464)", () => {
  it("holds Apple to its jobs host only", () => {
    expect([
      byHandTarget("https://jobs.apple.com/en-us/details/200648327/backend-software-engineer"),
      byHandTarget("https://www.apple.com/careers/"),
      byHandTarget("https://jobs.apple.com.example.com/en-us/details/1"),
    ]).toEqual([{ host: "jobs.apple.com", pathPrefix: "" }, null, null]);
  });
});

describe("byHandTarget with a trailing dot", () => {
  it("keeps Deloitte's whole host, never Google's careers path", () => {
    expect(byHandTarget("https://apply.deloitte.com./careers/1")).toEqual({
      host: "apply.deloitte.com.",
      pathPrefix: "",
    });
  });
});

describe("looksLikeValues", () => {
  it("refuses an answer whose site isn't a by-hand one", () => {
    expect(looksLikeValues({ applicationId: "x", site: "lever", contact: null, answers: [] })).toBe(
      false,
    );
  });

  it("takes employment positions only with an employer and YYYY-MM or YYYY-MM-DD dates", () => {
    const base = { applicationId: "x", site: "google", contact: null, answers: [] };
    expect([
      looksLikeValues({ ...base, positions: [{ employer: "A", start: "2021-03", end: null }] }),
      looksLikeValues({
        ...base,
        positions: [{ employer: "A", start: "2021-03-01", end: "2022-01" }],
      }),
      looksLikeValues({ ...base, positions: [{ employer: "A", start: "March 2021", end: null }] }),
      looksLikeValues({ ...base, positions: [{ employer: 7, start: "2021-03", end: null }] }),
      looksLikeValues({ ...base, positions: [{ employer: "A", start: "2021-03" }] }),
      looksLikeValues({ ...base, positions: "2021-03" }),
    ]).toEqual([true, true, false, false, false, false]);
  });
});
