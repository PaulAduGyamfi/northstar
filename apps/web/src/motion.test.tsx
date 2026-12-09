import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CountUp, countAt } from "./count-up";
import { ICON_NAMES, Icon } from "./icons";
import { slideFrom } from "./nav-slide";
import { Toast } from "./toast";

// The motion and pictures behind the finished look (NS-340, issue 661).

describe("the nav pill's slide", () => {
  it("starts from the last tab's place and width", () => {
    expect(slideFrom({ left: 40, width: 80 }, { left: 200, width: 100 })).toEqual({
      from: -160,
      scale: 0.8,
    });
  });

  it("doesn't slide on the first page or when the tab is the same", () => {
    expect([
      slideFrom(null, { left: 10, width: 50 }),
      slideFrom({ left: 10, width: 50 }, { left: 10, width: 50 }),
    ]).toEqual([null, null]);
  });
});

describe("a tile's count", () => {
  it("rises from 0 and ends on the real number", () => {
    expect([countAt(12, 0), countAt(12, 250), countAt(12, 500), countAt(12, 9_999)]).toEqual([
      0, 11, 12, 12,
    ]);
  });

  it("renders the real number for a screen reader and before script runs", () => {
    expect(renderToStaticMarkup(<CountUp value={7} className="tile-value" />)).toBe(
      '<span class="tile-value"><span aria-hidden="true">7</span><span class="visually-hidden">7</span></span>',
    );
  });
});

describe("the icons", () => {
  it("are hidden from screen readers and drawn in the text's own color", () => {
    const svgs = ICON_NAMES.map((name) => renderToStaticMarkup(<Icon name={name} />));
    expect(
      svgs.filter((s) => !s.includes('aria-hidden="true"') || !s.includes('stroke="currentColor"')),
    ).toEqual([]);
  });
});

describe("a toast", () => {
  it("is a status message a screen reader hears once", () => {
    expect(renderToStaticMarkup(<Toast message="Saved." id={1} />)).toBe(
      '<p class="toast" role="status">Saved.</p>',
    );
  });

  it("keeps its empty status region on the page without a message", () => {
    expect(renderToStaticMarkup(<Toast message={null} id={0} />)).toBe(
      '<p class="toast" role="status"></p>',
    );
  });
});

describe("the Queue's pictures", () => {
  it("give every kind of request a picture from the icon set", async () => {
    const { KIND_ICONS, KIND_WORDS } = await import("./approvals");
    const kinds = Object.keys(KIND_WORDS) as (keyof typeof KIND_ICONS)[];
    expect(kinds.filter((k) => !ICON_NAMES.includes(KIND_ICONS[k]))).toEqual([]);
  });
});
