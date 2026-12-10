import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PresetPicker } from "../app/settings/features/preset-picker";
import { PRESET_COST, PRESET_PROMISE, PRESET_WORDS } from "./feature-settings";

// "How much Northstar does for you" (NS-351 slice 2): three choices, the one in use marked.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const html = (preset: string | undefined) => renderToStaticMarkup(<PresetPicker preset={preset} />);

describe("the autonomy preset picker (NS-351 slice 2)", () => {
  it("marks the preset in use and offers the other two, with no main button", () => {
    const page = html("assisted");
    expect([
      page.match(/<li /g)?.length,
      page.match(/>In use</g)?.length,
      page.match(/>Use this</g)?.length,
      page.includes("primary"),
      page.includes(`You are using “${PRESET_WORDS.assisted.title}”.`),
    ]).toEqual([3, 1, 2, false, true]);
  });

  it("reads an unknown or missing preset as Custom and offers all three", () => {
    for (const preset of [undefined, "custom", "everything"]) {
      const page = html(preset);
      expect([page.includes("(Custom)"), page.match(/>Use this</g)?.length]).toEqual([true, 3]);
    }
  });

  it("says what every choice costs and what none of them changes", () => {
    const page = html("observe");
    expect([page.includes(PRESET_COST), page.includes(PRESET_PROMISE)]).toEqual([true, true]);
  });
});
