import { describe, expect, it } from "vitest";
import {
  PROFILE_SITE_TRIP_AFTER,
  type SiteAttempt,
  sendVerdict,
  shouldTripSite,
  siteTripReason,
} from "./site-breaker.js";

const stop = (
  reason: string,
  pressed = true,
  handoffOutcome: string | null = null,
): SiteAttempt => ({
  status: "needs_human",
  reason,
  pressed,
  handoffOutcome,
});
const sent: SiteAttempt = {
  status: "submitted",
  reason: null,
  pressed: true,
  handoffOutcome: null,
};

describe("what an attempt says about a site's sends (NS-572)", () => {
  it.each([
    ["no receipt after the press", stop("no_confirmation"), "unverified"],
    ["a timeout or crash after the press", stop("driver_error"), "unverified"],
    ["a check shown after the press", stop("captcha"), "unverified"],
    ["an ambiguous run with a press", stop("outcome_unknown"), "unverified"],
    [
      "an ambiguous run without a press row (doubt counts)",
      stop("outcome_unknown", false),
      "unverified",
    ],
    ["a confirmed send", sent, "verified"],
    [
      "a stop a receipt email later proved",
      stop("no_confirmation", true, "mail_confirmed"),
      "verified",
    ],
    ["a stop Paul marked sent by hand", stop("no_confirmation", true, "submitted"), "verified"],
    ["a stop before any press", stop("form_changed", false), "not_a_send"],
    ["a crash before any press", stop("driver_error", false), "not_a_send"],
    ["a check at open", stop("captcha", false), "not_a_send"],
    [
      "a run still going",
      { status: "in_progress", reason: null, pressed: true, handoffOutcome: null } as SiteAttempt,
      "not_a_send",
    ],
  ] as const)("reads %s as %s", (_name, attempt, verdict) => {
    expect(sendVerdict(attempt)).toBe(verdict);
  });
});

describe("when a site is switched off (NS-572, NS-587)", () => {
  it("trips after one unverified send, the canary's threshold", () => {
    expect([PROFILE_SITE_TRIP_AFTER, shouldTripSite([stop("no_confirmation")])]).toEqual([1, true]);
  });

  it("says why in the pause line, from the threshold", () => {
    expect([siteTripReason(), siteTripReason(2)]).toEqual([
      "Paused after 1 unverified send",
      "Paused after 2 unverified sends in a row",
    ]);
  });

  it("never trips when the newest send was verified", () => {
    expect(shouldTripSite([sent, stop("no_confirmation"), stop("no_confirmation")])).toBe(false);
  });

  it("never trips on a site with no sends yet", () => {
    expect(shouldTripSite([])).toBe(false);
  });

  it("skips stops before a press: they neither count nor reset the run", () => {
    expect([
      shouldTripSite([stop("form_changed", false), stop("outcome_unknown")]),
      shouldTripSite([stop("form_changed", false), stop("form_changed", false), sent]),
      shouldTripSite([stop("form_changed", false)]),
    ]).toEqual([true, false, false]);
  });
});
