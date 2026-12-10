import { describe, expect, it } from "vitest";
import {
  BUILT_IN_KIND_RULES,
  evaluateBuiltInKind,
  isDefaultOnKind,
  parsePolicySet,
} from "./approval.js";
import {
  isRecruiterReplyBody,
  RECRUITER_REPLY_SENTENCES,
  RECRUITER_REPLY_THANKS,
} from "./recruiter-reply.js";

const body = (greeting: string, sentence: string) =>
  `${greeting} ${RECRUITER_REPLY_THANKS} ${sentence}`;

describe("isRecruiterReplyBody (ADR-0051)", () => {
  it("accepts each letter's own sentence, with or without a plain first name", () => {
    expect([
      isRecruiterReplyBody(body("Hi,", RECRUITER_REPLY_SENTENCES.interested), "A"),
      isRecruiterReplyBody(body("Hi Jo,", RECRUITER_REPLY_SENTENCES.interested), "B"),
      isRecruiterReplyBody(body("Hi,", RECRUITER_REPLY_SENTENCES.more_info), "C"),
      isRecruiterReplyBody(body("Hi Sam,", RECRUITER_REPLY_SENTENCES.decline), "D"),
    ]).toEqual([true, true, true, true]);
  });

  it("refuses another letter's sentence", () => {
    expect(isRecruiterReplyBody(body("Hi,", RECRUITER_REPLY_SENTENCES.interested), "D")).toBe(
      false,
    );
  });

  it("refuses anything for an F, which gets no reply", () => {
    expect(isRecruiterReplyBody(body("Hi,", RECRUITER_REPLY_SENTENCES.decline), "F")).toBe(false);
  });

  it("refuses a body with anything added, or a greeting name that isn't a plain first name", () => {
    expect([
      isRecruiterReplyBody(`${body("Hi,", RECRUITER_REPLY_SENTENCES.interested)} Call me.`, "A"),
      isRecruiterReplyBody(body("Hi jo,", RECRUITER_REPLY_SENTENCES.interested), "A"),
      isRecruiterReplyBody(body("Hi Jo Smith,", RECRUITER_REPLY_SENTENCES.interested), "A"),
      isRecruiterReplyBody(body("Hello,", RECRUITER_REPLY_SENTENCES.interested), "A"),
    ]).toEqual([false, false, false, false]);
  });
});

describe("built-in kind rules (ADR-0051)", () => {
  it("has a built-in rule for prep plans, follow-ups and recruiter replies, never answers", () => {
    expect([
      isDefaultOnKind("prep_plan"),
      isDefaultOnKind("follow_up_nudge"),
      isDefaultOnKind("recruiter_reply"),
      isDefaultOnKind("answer"),
    ]).toEqual([true, true, true, false]);
  });

  it("approves under the kind's built-in rule below its daily limit", () => {
    expect(evaluateBuiltInKind("recruiter_reply", 9)).toEqual({
      auto: true,
      rule: "Recruiter replies by default",
    });
  });

  it("keeps the request waiting once the day's limit is reached", () => {
    expect(evaluateBuiltInKind("prep_plan", 5)).toEqual({
      auto: false,
      why: [{ rule: "Prep plans by default", failed: ["daily_limit"] }],
    });
  });

  it("refuses a saved rule that takes a built-in rule's name", () => {
    const parsed = parsePolicySet([
      { name: BUILT_IN_KIND_RULES.follow_up_nudge.name, kind: "follow_up_nudge" },
    ]);
    expect(parsed.ok).toBe(false);
  });

  it("accepts a saved recruiter reply rule under its own name", () => {
    const parsed = parsePolicySet([
      { name: "Recruiter replies", kind: "recruiter_reply", maxPerDay: 4 },
    ]);
    expect(parsed.ok).toBe(true);
  });
});
