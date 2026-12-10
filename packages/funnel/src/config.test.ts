import { describe, expect, it } from "vitest";
import {
  FunnelConfigError,
  inboxSteps,
  loadFollowUpNudges,
  loadFunnelConfig,
  loadInboxSteps,
  loadPrepConfig,
  loadRecruiterReplies,
} from "./config.js";

// The funnel's settings (NS-238 item 1 slice 2). No real environment is read.

describe("loadFunnelConfig", () => {
  it("reads RECRUITER_EXTRACT as on or off, unset or empty meaning off", () => {
    expect([
      loadFunnelConfig({ RECRUITER_EXTRACT: "on" }),
      loadFunnelConfig({ RECRUITER_EXTRACT: "off" }),
      loadFunnelConfig({ RECRUITER_EXTRACT: "" }),
      loadFunnelConfig({}),
    ]).toEqual([
      { recruiterExtract: true },
      { recruiterExtract: false },
      { recruiterExtract: false },
      { recruiterExtract: false },
    ]);
  });

  it("refuses any other value by the setting's name, never echoing the value", () => {
    let caught: unknown;
    try {
      loadFunnelConfig({ RECRUITER_EXTRACT: "yes-please" });
    } catch (e) {
      caught = e;
    }
    expect([
      caught instanceof FunnelConfigError,
      (caught as Error).message,
      (caught as Error).message.includes("yes-please"),
    ]).toEqual([true, "RECRUITER_EXTRACT must be on or off", false]);
  });
});

describe("loadRecruiterReplies", () => {
  it("reads RECRUITER_REPLIES as on or off, unset or empty meaning off", () => {
    expect([
      loadRecruiterReplies({ RECRUITER_REPLIES: "on" }),
      loadRecruiterReplies({ RECRUITER_REPLIES: "off" }),
      loadRecruiterReplies({ RECRUITER_REPLIES: "" }),
      loadRecruiterReplies({ RECRUITER_EXTRACT: "on" }),
    ]).toEqual([true, false, false, false]);
  });

  it("refuses any other value by the setting's name, never echoing the value", () => {
    let caught: unknown;
    try {
      loadRecruiterReplies({ RECRUITER_REPLIES: "always" });
    } catch (e) {
      caught = e;
    }
    expect([caught instanceof FunnelConfigError, (caught as Error).message]).toEqual([
      true,
      "RECRUITER_REPLIES must be on or off",
    ]);
  });
});

// The message a refused setting gives; the value is never in it.
const refusal = (settings: Record<string, string>): string => {
  try {
    loadPrepConfig(settings);
  } catch (e) {
    if (e instanceof FunnelConfigError) return e.message;
    throw e;
  }
  throw new Error("not refused");
};

describe("loadPrepConfig (NS-241 slice 5)", () => {
  it("takes PREP_TIME_ZONE, else ALERT_TIME_ZONE, with 9 to 5 by default", () => {
    expect([
      loadPrepConfig({ PREP_TIME_ZONE: "Europe/Berlin", ALERT_TIME_ZONE: "UTC" }),
      loadPrepConfig({ ALERT_TIME_ZONE: "UTC" }),
    ]).toEqual([
      { timeZone: "Europe/Berlin", workingHours: { start: 540, end: 1020 }, bufferMinutes: 15 },
      { timeZone: "UTC", workingHours: { start: 540, end: 1020 }, bufferMinutes: 15 },
    ]);
  });

  it("reads PREP_WORKING_HOURS as HH:MM-HH:MM in minutes after midnight", () => {
    expect(loadPrepConfig({ PREP_TIME_ZONE: "UTC", PREP_WORKING_HOURS: "08:30-18:00" })).toEqual({
      timeZone: "UTC",
      workingHours: { start: 510, end: 1080 },
      bufferMinutes: 15,
    });
  });

  it("reads PREP_BUFFER_MINUTES as whole minutes from 0 to 120 (NS-359)", () => {
    const buffer = (v: string) => loadPrepConfig({ PREP_TIME_ZONE: "UTC", PREP_BUFFER_MINUTES: v });
    expect([
      buffer("0").bufferMinutes,
      buffer("30").bufferMinutes,
      buffer("").bufferMinutes,
    ]).toEqual([0, 30, 15]);
    const message = "PREP_BUFFER_MINUTES must be a whole number of minutes from 0 to 120";
    expect(
      ["121", "-5", "1.5", "ten", "0x10"].map((v) =>
        refusal({ PREP_TIME_ZONE: "UTC", PREP_BUFFER_MINUTES: v }),
      ),
    ).toEqual([message, message, message, message, message]);
  });

  it("refuses a missing or unknown zone and bad hours by the setting's name only", () => {
    expect([
      refusal({}),
      refusal({ PREP_TIME_ZONE: "Mars/Olympus_Mons" }),
      refusal({ ALERT_TIME_ZONE: "Mars/Olympus_Mons" }),
      refusal({ PREP_TIME_ZONE: "UTC", PREP_WORKING_HOURS: "17:00-09:00" }),
      refusal({ PREP_TIME_ZONE: "UTC", PREP_WORKING_HOURS: "nine to five" }),
    ]).toEqual([
      "PREP_TIME_ZONE (or ALERT_TIME_ZONE) must name your time zone",
      "PREP_TIME_ZONE is not a known IANA time zone",
      "ALERT_TIME_ZONE is not a known IANA time zone",
      "PREP_WORKING_HOURS must be HH:MM-HH:MM, start before end",
      "PREP_WORKING_HOURS must be HH:MM-HH:MM, start before end",
    ]);
  });
});

describe("loadFollowUpNudges", () => {
  it("reads FOLLOW_UP_NUDGES as on or off, unset or empty meaning off", () => {
    expect([
      loadFollowUpNudges({ FOLLOW_UP_NUDGES: "on" }),
      loadFollowUpNudges({ FOLLOW_UP_NUDGES: "off" }),
      loadFollowUpNudges({ FOLLOW_UP_NUDGES: "" }),
      loadFollowUpNudges({ RECRUITER_REPLIES: "on" }),
    ]).toEqual([true, false, false, false]);
  });

  it("refuses any other value by the setting's name, never echoing the value", () => {
    let caught: unknown;
    try {
      loadFollowUpNudges({ FOLLOW_UP_NUDGES: "yes" });
    } catch (e) {
      caught = e;
    }
    expect([caught instanceof FunnelConfigError, (caught as Error).message]).toEqual([
      true,
      "FOLLOW_UP_NUDGES must be on or off",
    ]);
  });
});

// The inbox steps in effect for one run (NS-319 slice 4): Paul's setting in the app wins.
describe("inboxSteps", () => {
  // NS-398: every setting starts on (Paul on #842, "Turn them all on by default").
  it("is all on with nothing stored and nothing in the file", () => {
    expect(inboxSteps({}, {})).toEqual({
      recruiterExtract: true,
      recruiterReplies: true,
      followUpNudges: true,
    });
  });

  it("keeps each step off that the file turns off, while nothing is stored", () => {
    expect(
      inboxSteps(
        { RECRUITER_EXTRACT: "off", RECRUITER_REPLIES: "off", FOLLOW_UP_NUDGES: "off" },
        {},
      ),
    ).toEqual({ recruiterExtract: false, recruiterReplies: false, followUpNudges: false });
  });

  it("keeps each step off that Paul turned off in the app", () => {
    expect(
      inboxSteps(
        {},
        { recruiter_extract: "off", recruiter_replies: "off", follow_up_nudges: "off" },
      ),
    ).toEqual({ recruiterExtract: false, recruiterReplies: false, followUpNudges: false });
  });

  it("turns each step on from Paul's stored setting while the file says off", () => {
    expect(
      inboxSteps(
        { RECRUITER_EXTRACT: "off", RECRUITER_REPLIES: "off", FOLLOW_UP_NUDGES: "off" },
        { recruiter_extract: "on", recruiter_replies: "on", follow_up_nudges: "on" },
      ),
    ).toEqual({ recruiterExtract: true, recruiterReplies: true, followUpNudges: true });
  });

  it("keeps a step off when Paul turned it off while the file says on", () => {
    expect(
      inboxSteps(
        { RECRUITER_EXTRACT: "on", RECRUITER_REPLIES: "on", FOLLOW_UP_NUDGES: "on" },
        { recruiter_extract: "off", recruiter_replies: null, follow_up_nudges: "off" },
      ),
    ).toEqual({ recruiterExtract: false, recruiterReplies: true, followUpNudges: false });
  });

  it("still stops the run on a bad file value, naming the setting, whatever is stored", () => {
    expect(() => inboxSteps({ FOLLOW_UP_NUDGES: "yes" }, { follow_up_nudges: "on" })).toThrow(
      "FOLLOW_UP_NUDGES must be on or off",
    );
  });
});

describe("loadInboxSteps", () => {
  it("stops the run with the read's own error when Paul's settings can't be read", async () => {
    const failed = new TypeError("database down");
    await expect(
      loadInboxSteps({ RECRUITER_EXTRACT: "on" }, async () => {
        throw failed;
      }),
    ).rejects.toBe(failed);
  });

  it("still stops on a bad file value after a good read, naming the setting", async () => {
    await expect(loadInboxSteps({ RECRUITER_REPLIES: "maybe" }, async () => ({}))).rejects.toThrow(
      "RECRUITER_REPLIES must be on or off",
    );
  });

  it("gives the steps in effect after a good read", async () => {
    await expect(loadInboxSteps({}, async () => ({ follow_up_nudges: "off" }))).resolves.toEqual({
      recruiterExtract: true,
      recruiterReplies: true,
      followUpNudges: false,
    });
  });
});
