import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SharePanel, TakeDownAnyway } from "../app/settings/card/share-panel";
import { liveLines, type ShareStatus, shareCodeWords } from "./career-dna-share";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// Account -> Career DNA card (NS-525, ADR-0081). Synthetic ids only.

const NONE: ShareStatus = { live: null, ready: null, waiting: null };
const html = (status: ShareStatus) =>
  renderToStaticMarkup(<SharePanel status={status} linkBase="http://127.0.0.1:3200" />);
const ticked = (markup: string) => (markup.match(/type="checkbox"/g) ?? []).length;

describe("the share panel (NS-525)", () => {
  it("offers three ticks, all off, and asks to share without sharing", () => {
    const markup = html(NONE);
    expect([
      ticked(markup),
      markup.includes("checked"),
      markup.includes("Ask to share your card"),
      markup.includes("Publish your card"),
    ]).toEqual([3, false, true, false]);
  });

  it("sends Paul to To approve while his card waits, with no second ask", () => {
    const markup = html({
      ...NONE,
      waiting: { requestId: "2b0c0d0e-1111-4222-8333-444455556666" },
    });
    expect([markup.includes('href="/approvals"'), ticked(markup)]).toEqual([true, 0]);
  });

  it("holds Publish on the server's render, where the browser's clock isn't read yet", () => {
    const markup = html({
      ...NONE,
      ready: { decisionId: "d1", effectiveAt: "2026-12-18T12:02:00.000Z" },
    });
    expect(/<button[^>]*disabled=""[^>]*>Publish your card/.test(markup)).toBe(true);
  });

  it("shows a live card's views with Take the card down and Share it again", () => {
    const markup = html({
      ...NONE,
      live: { publishedAt: "2026-12-18T12:05:00.000Z", views: 3, outOfDate: false },
    });
    expect([
      markup.includes("Your card is live since Dec 18, 2026. Seen 3 times."),
      markup.includes("Take the card down"),
      markup.includes("Share it again"),
    ]).toEqual([true, true, true]);
  });

  it("keeps a take-down button when the card's status can't be read", () => {
    expect(renderToStaticMarkup(<TakeDownAnyway />).includes("Take any live card down")).toBe(true);
  });

  it("never uses the page's one main button", () => {
    expect(html(NONE).includes("primary")).toBe(false);
  });
});

describe("the share panel's words (NS-525)", () => {
  it("says a live card is out of date once the report changes", () => {
    expect(
      liveLines({ publishedAt: "2026-12-18T12:05:00.000Z", views: 1, outOfDate: true }),
    ).toEqual([
      "Your card is live since Dec 18, 2026. Seen once.",
      "Your report changed since then. Share it again to update the card.",
    ]);
  });

  it("words every code the share endpoints answer, and anything else plainly", () => {
    const codes = [
      "off",
      "paused",
      "no_report",
      "cant_show",
      "already_waiting",
      "wait",
      "not_approved",
      "daily_limit",
      "not_found",
      "changed",
    ];
    const fallback = shareCodeWords("something_else");
    expect([
      codes.filter((c) => shareCodeWords(c) === fallback),
      fallback,
      shareCodeWords(undefined),
    ]).toEqual([
      [],
      "Northstar couldn't do this right now. Nothing changed. Try again soon.",
      fallback,
    ]);
  });
});

describe("To approve's wiring for the card (NS-525)", () => {
  const QUEUE = readFileSync(
    join(__dirname, "..", "app", "approvals", "approval-queue.tsx"),
    "utf8",
  );

  it("routes the card's request to its own preview, which marks it shown", () => {
    expect(
      /item\.kind === "career_dna_publish"\)\s*return \(\s*<CardPreview[\s\S]*?onShown=\{\(\) => onAnswersShown\(item\.requestId\)\}/.test(
        QUEUE,
      ),
    ).toBe(true);
  });

  it("says on the card to show it first until it was shown", () => {
    expect(
      /current\.kind === "career_dna_publish" && !answersShown\.has\(current\.requestId\) \? \(\s*<p className="who-for">\{SHOW_CARD_FIRST\}<\/p>/.test(
        QUEUE,
      ),
    ).toBe(true);
  });
});
