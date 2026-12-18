import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildCardView,
  CARD_CHOICES_OFF,
  CARD_FOOTER,
  CARD_MAX_ROLES,
  type CardChoices,
  type CardSource,
  type CardView,
  cardViewSha256,
  parseCardView,
} from "./career-dna-card.js";
import { cardPageHtml, cardSvg, PUBLIC_CARD_HEADERS } from "./career-dna-card-render.js";

// The Career DNA share card's public view (NS-525, ADR-0081 items 4, 5 and 8). Synthetic data:
// invented employers only.

const source: CardSource = {
  report: {
    createdAt: new Date("2026-12-01T22:30:00Z"),
    archetypeLabel: "The Systems Builder",
    dimensions: [
      { key: "engineering", band: "high", points: 42, evidenceCount: 9 },
      { key: "leadership", band: "not_enough", points: null, evidenceCount: 1 },
    ],
  },
  roles: [
    { employer: "Globex", startMonth: "2021-03", endMonth: null, isCurrent: true },
    { employer: "Initech", startMonth: "2018-06", endMonth: "2021-02", isCurrent: false },
  ],
};

const BASE = {
  archetype: "The Systems Builder",
  builtOn: "2026-12-01",
  footer: CARD_FOOTER,
};
const PLAIN_DIMENSIONS = [
  { name: "Engineering", band: "high" },
  { name: "Leadership", band: "not_enough" },
];

const only = (field: keyof CardChoices): CardChoices => ({ ...CARD_CHOICES_OFF, [field]: true });

function viewOf(src: CardSource, choices = CARD_CHOICES_OFF): CardView {
  const built = buildCardView(src, choices);
  if (!built.ok) throw new Error(built.refusal);
  return built.view;
}

const withReport = (report: Partial<CardSource["report"]>): CardSource => ({
  ...source,
  report: { ...source.report, ...report },
});
const withEmployer = (employer: string): CardSource => ({
  ...source,
  roles: [{ employer, startMonth: "2018-06", endMonth: "2021-02", isCurrent: false }],
});

describe("the card view (NS-525)", () => {
  it("shows no employer, year, points or evidence count while every choice is off", () => {
    expect(viewOf(source)).toEqual({
      ...BASE,
      dimensions: PLAIN_DIMENSIONS,
      choices: CARD_CHOICES_OFF,
    });
  });

  it("adds only the employers when only employers is on", () => {
    expect(viewOf(source, only("employers"))).toEqual({
      ...BASE,
      dimensions: PLAIN_DIMENSIONS,
      roles: [{ employer: "Globex" }, { employer: "Initech" }],
      choices: only("employers"),
    });
  });

  it("adds only the role years when only role_years is on", () => {
    expect(viewOf(source, only("role_years"))).toEqual({
      ...BASE,
      dimensions: PLAIN_DIMENSIONS,
      roles: [
        { from: "2021", to: "now" },
        { from: "2018", to: "2021" },
      ],
      choices: only("role_years"),
    });
  });

  it("adds only the points and evidence counts when only figures is on", () => {
    expect(viewOf(source, only("figures"))).toEqual({
      ...BASE,
      dimensions: [
        { name: "Engineering", band: "high", points: 42, evidence: 9 },
        { name: "Leadership", band: "not_enough", points: null, evidence: 1 },
      ],
      choices: only("figures"),
    });
  });

  it("keeps no archetype when the report has none", () => {
    expect(viewOf(withReport({ archetypeLabel: null })).archetype).toBe(null);
  });

  it("shows at most twelve roles", () => {
    const roles = Array.from({ length: 15 }, (_, i) => ({
      employer: `Company ${i}`,
      startMonth: null,
      endMonth: null,
      isCurrent: false,
    }));
    expect(viewOf({ ...source, roles }, only("employers")).roles?.length).toBe(CARD_MAX_ROLES);
  });

  it("refuses a report it can't show honestly, never echoing what it refused", () => {
    const dim = (key: string, band = "high", points = 1) => [
      { key, band, points, evidenceCount: 3 },
    ];
    expect([
      buildCardView(withReport({ archetypeLabel: "<b>Rockstar</b>" }), CARD_CHOICES_OFF),
      buildCardView(withReport({ dimensions: dim("salary") }), CARD_CHOICES_OFF),
      buildCardView(withReport({ dimensions: dim("toString") }), CARD_CHOICES_OFF),
      buildCardView(withReport({ dimensions: dim("engineering", "superb") }), CARD_CHOICES_OFF),
      buildCardView(withReport({ dimensions: [] }), CARD_CHOICES_OFF),
      buildCardView(withReport({ dimensions: dim("engineering", "high", 5000) }), only("figures")),
      buildCardView(withReport({ createdAt: new Date("not a date") }), CARD_CHOICES_OFF),
    ]).toEqual([
      { ok: false, refusal: "unknown_archetype" },
      { ok: false, refusal: "unknown_dimension" },
      { ok: false, refusal: "unknown_dimension" },
      { ok: false, refusal: "unknown_band" },
      { ok: false, refusal: "no_dimensions" },
      { ok: false, refusal: "out_of_range" },
      { ok: false, refusal: "out_of_range" },
    ]);
  });

  it("strips hidden and bidi characters from an employer's name, and drops one left empty", () => {
    expect([
      viewOf(withEmployer("Glo\u202Ebex\u0000 Corp\uFFFF"), only("employers")).roles,
      viewOf(withEmployer("\u200B\u202E"), only("employers")).roles,
    ]).toEqual([[{ employer: "Globex Corp" }], []]);
  });

  it("cuts a long employer's name by whole characters", () => {
    const name = `${"a".repeat(79)}😀😀`;
    expect(viewOf(withEmployer(name), only("employers")).roles).toEqual([
      { employer: `${"a".repeat(79)}` },
    ]);
  });
});

describe("reading a stored view (NS-525)", () => {
  const view = viewOf(source);

  it("reads back a view it built", () => {
    expect(parseCardView(view)).toEqual(view);
  });

  it("refuses any field outside the allow-list", () => {
    expect([
      parseCardView({ ...view, email: "someone@example.com" }),
      parseCardView({ ...view, dimensions: [{ name: "Engineering", band: "high", atomId: "a1" }] }),
      parseCardView({ ...view, footer: "Hire me" }),
      parseCardView(JSON.parse(`{"__proto__":{"x":1},${JSON.stringify(view).slice(1)}`)),
      parseCardView({ ...view, constructor: "x" }),
    ]).toEqual([null, null, null, null, null]);
  });

  it("refuses a field its stored choices leave off", () => {
    const roles = (r: object) => ({ ...view, roles: [r] });
    expect([
      parseCardView({
        ...view,
        dimensions: [{ name: "Engineering", band: "high", points: 42, evidence: 9 }],
      }),
      parseCardView(roles({ employer: "Globex" })),
      parseCardView(roles({ from: "2018", to: "2021" })),
      parseCardView({ ...roles({ from: "2018" }), choices: only("employers") }),
      parseCardView({ ...roles({ employer: "Globex" }), choices: only("role_years") }),
      parseCardView({ ...view, choices: only("figures") }),
    ]).toEqual([null, null, null, null, null, null]);
  });

  it("refuses a stored employer with a hidden or bidi character", () => {
    expect(
      parseCardView({ ...view, roles: [{ employer: "Glo\u202Ebex" }], choices: only("employers") }),
    ).toBe(null);
  });
});

describe("the view's hash (NS-525)", () => {
  // Every key reversed at every level: the hash must not depend on order.
  const reversed = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(reversed)
      : v !== null && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .reverse()
              .map(([k, x]) => [k, reversed(x)]),
          )
        : v;

  it("is the same whatever the key order at any level", () => {
    const view = viewOf(source, { employers: true, role_years: true, figures: true });
    expect(cardViewSha256(reversed(view) as CardView)).toBe(cardViewSha256(view));
  });

  it("differs for each choice turned on", () => {
    const off = cardViewSha256(viewOf(source));
    const hashes = (["employers", "role_years", "figures"] as const).map((f) =>
      cardViewSha256(viewOf(source, only(f))),
    );
    expect(new Set([off, ...hashes]).size).toBe(4);
  });
});

describe("the card's page and image (NS-525)", () => {
  const hostile = viewOf(withEmployer(`<script>alert("x")</script> & 'Co'`), only("employers"));
  const escaped = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;Co&#39;";

  it("escapes an employer's name on the page", () => {
    const html = cardPageHtml(hostile);
    expect([html.includes("<script"), html.includes(escaped)]).toEqual([false, true]);
  });

  it("escapes an employer's name in the image", () => {
    const svg = cardSvg(hostile);
    expect([svg.includes("<script"), svg.includes(escaped)]).toEqual([false, true]);
  });

  it("titles a card with no archetype plainly on the page and in the image", () => {
    const view = viewOf(withReport({ archetypeLabel: null }));
    expect([
      cardPageHtml(view).match(/<title>(.*?)<\/title>/)?.[1],
      cardPageHtml(view).match(/<h1>(.*?)<\/h1>/)?.[1],
      cardSvg(view).match(/font-size="48">(.*?)<\/text>/)?.[1],
    ]).toEqual(["Career DNA", "Career DNA", "Career DNA"]);
  });

  it("sends exactly ADR-0081's headers, allowing only the page's own style", () => {
    const style = cardPageHtml(viewOf(source)).match(/<style>(.*?)<\/style>/)?.[1] ?? "";
    const hash = createHash("sha256").update(style).digest("base64");
    expect(PUBLIC_CARD_HEADERS).toEqual({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
      "content-security-policy": `default-src 'none'; style-src 'sha256-${hash}'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
  });
});
