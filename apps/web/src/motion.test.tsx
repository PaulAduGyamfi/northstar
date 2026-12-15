import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ICON_NAMES, Icon } from "./icons";
import { RetryLabel } from "./loading-wire";
import { Toast } from "./toast";

// The motion and pictures behind the finished look (NS-340, issue 661).

describe("the retry label", () => {
  it.each([
    ["starting", "Starting…"],
    ["checking", "Checking…"],
  ] as const)("shows the logo and readable text while %s", (phase, label) => {
    const html = renderToStaticMarkup(<RetryLabel phase={phase}>Try again now</RetryLabel>);
    expect(html).toContain('<span class="progress-spinner" aria-hidden="true">');
    expect(html).toContain(label);
    expect(html).not.toContain("Try again now");
  });

  it("restores the action without a spinner after the wait", () => {
    expect(renderToStaticMarkup(<RetryLabel phase={null}>Try again now</RetryLabel>)).toBe(
      "Try again now",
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
