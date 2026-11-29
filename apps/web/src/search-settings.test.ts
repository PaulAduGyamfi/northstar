import { describe, expect, it } from "vitest";
import {
  type AlertSettings,
  alertRows,
  changeBody,
  clockWords,
  quietValue,
  saveWords,
} from "./search-settings";

// Settings → Search (NS-199 slice 3): the alert settings in words and the bodies the page sends.

const settings: AlertSettings = {
  quiet: "22:00-07:00",
  timeZone: "America/New_York",
  tier1InQuietHours: true,
  sources: { quiet: "default", timeZone: "stored", tier1: "default" },
  unknownStoredZone: false,
};

describe("alertRows", () => {
  it("words each setting and says whether Paul chose it or it is the starting setting", () => {
    expect(alertRows(settings)).toEqual([
      {
        field: "quiet",
        label: "Quiet hours",
        value: "10 PM to 7 AM",
        source: "Northstar's starting setting.",
      },
      {
        field: "zone",
        label: "Your time zone",
        value: "America/New_York",
        source: "You chose this.",
      },
      {
        field: "tier1",
        label: "Companies you care most about can still alert you in quiet hours",
        value: "Yes",
        source: "Northstar's starting setting.",
      },
    ]);
  });

  it("says quiet hours are off, and when a chosen zone isn't one this computer knows", () => {
    const rows = alertRows({ ...settings, quiet: "off", unknownStoredZone: true });
    expect([rows[0]?.value, rows[1]?.source]).toEqual([
      "Off",
      "Northstar's starting setting: the time zone you chose isn't one this computer knows.",
    ]);
  });

  it("never says tier, IANA, default or set here", () => {
    const text = JSON.stringify(alertRows(settings));
    expect(/tier|IANA|default|set here/i.test(text.replaceAll('"tier1"', ""))).toBe(false);
  });
});

describe("clockWords (NS-303)", () => {
  it("says a clock time the way people do", () => {
    expect(["00:00", "07:30", "12:00", "22:00", "23:05"].map(clockWords)).toEqual([
      "12 AM",
      "7:30 AM",
      "12 PM",
      "10 PM",
      "11:05 PM",
    ]);
  });
});

describe("quietValue", () => {
  it("sends off, or two different times as a range", () => {
    expect(quietValue(true, "", "")).toBe("off");
    expect(quietValue(false, "23:00", "06:30")).toBe("23:00-06:30");
  });

  it("sends nothing for equal or missing times", () => {
    expect(quietValue(false, "07:00", "07:00")).toBeNull();
    expect(quietValue(false, "", "06:30")).toBeNull();
  });
});

describe("changeBody and saveWords", () => {
  it("names the setting and its value, or null to use the default", () => {
    expect(changeBody("tier1", "false")).toBe('{"field":"tier1","value":"false"}');
    expect(changeBody("zone", null)).toBe('{"field":"zone","value":null}');
  });

  it("says what the API answered", () => {
    expect(saveWords(200, true)).toBe("Saved.");
    expect(saveWords(200, false)).toBe("Nothing changed.");
    expect(saveWords(400, null)).toBe("Not saved: check the value and try again.");
    expect(saveWords(503, null)).toBe("Not saved. Try again in a moment.");
  });
});
