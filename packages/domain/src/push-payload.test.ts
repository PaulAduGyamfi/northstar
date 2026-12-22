import { describe, expect, it } from "vitest";
import { SUBMISSION_ATS } from "./apply-package.js";
import { feedLine } from "./feed.js";
import {
  ageText,
  encodePushPayload,
  MAX_FRESH_AGE_MINUTES,
  MAX_PUSH_PAYLOAD_BYTES,
  MAX_WAITING_MORE,
  PUSH_HANDOFF_REASONS,
  PUSH_MAY_HAVE_GONE,
  PUSH_REQUEST_KINDS,
  type PushEnding,
  type PushPayload,
  pushActions,
  pushPath,
  pushWords,
} from "./push-payload.js";

const ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const APP = "2c8e7a10-3f4b-4d5c-8e6f-7a8b9c0d1e2f";
const handoff = {
  v: 1,
  kind: "handoff",
  id: ID,
  application: APP,
  ats: "greenhouse",
  reason: "captcha",
} as const;

describe("encodePushPayload (NS-193, ADR-0032 item 4)", () => {
  it("encodes a handoff push as its kind, id and codes only", () => {
    expect(encodePushPayload(handoff)).toBe(
      `{"v":1,"kind":"handoff","id":"${ID}","application":"${APP}","ats":"greenhouse","reason":"captcha"}`,
    );
  });

  it("refuses any extra field, so no URL, company or job title can ride along", () => {
    for (const extra of [
      { url: "https://boards.greenhouse.io/acme/jobs/1" },
      { applyUrl: "https://example.com/apply" },
      { company: "Acme" },
      { title: "Staff Engineer" },
      { jobTitle: "Staff Engineer" },
      { body: "Hi Paul, your code is 123456" },
    ]) {
      expect(encodePushPayload({ ...handoff, ...extra })).toBeNull();
    }
  });

  it("refuses a URL, name or free text in place of a code", () => {
    expect(encodePushPayload({ ...handoff, ats: "https://evil.example.com" })).toBeNull();
    expect(encodePushPayload({ ...handoff, ats: "Acme Corp" })).toBeNull();
    expect(encodePushPayload({ ...handoff, reason: "open https://evil.example.com" })).toBeNull();
    expect(encodePushPayload({ ...handoff, id: "https://evil.example.com" })).toBeNull();
    expect(encodePushPayload({ ...handoff, kind: "custom" })).toBeNull();
    expect(encodePushPayload({ ...handoff, v: 2 })).toBeNull();
  });

  it("refuses a stop that opens no handoff, such as an application that wasn't waiting", () => {
    expect(encodePushPayload({ ...handoff, reason: "status_conflict" })).toBeNull();
  });

  it("encodes a stop after the browser was reached as its code (NS-383 slice 2)", () => {
    expect(encodePushPayload({ ...handoff, reason: "driver_error" })).toBe(
      `{"v":1,"kind":"handoff","id":"${ID}","application":"${APP}","ats":"greenhouse","reason":"driver_error"}`,
    );
  });

  it("keeps every possible handoff push under the size cap, with no ':' or '/' beyond the JSON", () => {
    for (const ats of SUBMISSION_ATS) {
      for (const reason of PUSH_HANDOFF_REASONS) {
        const json = encodePushPayload({ ...handoff, ats, reason });
        expect(json).not.toBeNull();
        expect(Buffer.byteLength(json ?? "", "utf8")).toBeLessThanOrEqual(MAX_PUSH_PAYLOAD_BYTES);
        expect(json).not.toMatch(/https?:|\/\/|www\./);
      }
    }
  });
});

describe("pushWords (NS-193)", () => {
  it("never names the job site's software, for any site (NS-309, NS-328 slice 4j)", () => {
    expect(pushWords({ ...handoff, ats: "smartrecruiters", reason: "captcha" }).body).toBe(
      "A check that you're a person. Open Northstar to finish it.",
    );
  });

  it("says where it stopped and why, in the feed's own words", () => {
    const words = pushWords(handoff);
    expect(words).toEqual({
      title: "Finish it yourself",
      body: "A check that you're a person. Open Northstar to finish it.",
      tag: `handoff:${ID}`,
    });
    for (const ats of SUBMISSION_ATS) {
      for (const reason of PUSH_HANDOFF_REASONS) {
        const p: PushPayload = { ...handoff, ats, reason };
        // The shown stop line (NS-432) ↔ the push's title and body.
        const feed = feedLine({
          type: "apply_submission.needs_human",
          actor: "agent:apply",
          reason: "",
          payload: { applicationId: ID, ats, reason },
        });
        const rest = feed.replace(/^Finish it yourself: /, "");
        const fromFeed = rest.charAt(0).toUpperCase() + rest.slice(1);
        const next = PUSH_MAY_HAVE_GONE.includes(reason as PushEnding)
          ? "Open Northstar and check before you send it again."
          : "Open Northstar to finish it.";
        expect(pushWords(p).body).toBe(`${fromFeed}. ${next}`);
      }
    }
  });

  it("asks Paul to check before sending again when the form may have gone out (NS-383)", () => {
    expect(pushWords({ ...handoff, reason: "no_confirmation" }).body).toBe(
      "The site gave no clear receipt. Open Northstar and check before you send it again.",
    );
  });

  it("asks Paul to finish a form Northstar couldn't fill in safely (NS-383)", () => {
    expect(pushWords({ ...handoff, ats: "generic", reason: "form_changed" }).body).toBe(
      "The page changed. Open Northstar to finish it.",
    );
  });
});

describe("approval pushes (NS-204)", () => {
  it("encodes an approval push as its kind, id and request kind only", () => {
    expect(encodePushPayload({ v: 1, kind: "approval", id: ID, request: "email_reply" })).toBe(
      `{"v":1,"kind":"approval","id":"${ID}","request":"email_reply"}`,
    );
  });

  it("refuses a subject, a draft, a URL, a bad id and the vault reveal", () => {
    const base = { v: 1, kind: "approval", id: ID, request: "application_package" };
    expect([
      encodePushPayload({ ...base, subject: "Example Corp, Staff Engineer" }),
      encodePushPayload({ ...base, body: "Hi Jo, thanks for reaching out" }),
      encodePushPayload({ ...base, url: "https://evil.example.com" }),
      encodePushPayload({ ...base, id: "not-a-uuid" }),
      encodePushPayload({ ...base, request: "vault_reveal" }),
    ]).toEqual([null, null, null, null, null]);
  });

  it("never pushes a request to publish the Career DNA card (NS-525)", () => {
    expect(
      encodePushPayload({ v: 1, kind: "approval", id: ID, request: "career_dna_publish" }),
    ).toBe(null);
  });

  it("keeps every approval push under the size cap", () => {
    for (const request of PUSH_REQUEST_KINDS) {
      const json = encodePushPayload({ v: 1, kind: "approval", id: ID, request });
      expect(json !== null && Buffer.byteLength(json) <= MAX_PUSH_PAYLOAD_BYTES).toBe(true);
    }
  });

  it("words a request in fixed words and opens it in the Queue", () => {
    const p = { v: 1, kind: "approval", id: ID, request: "application_package" } as const;
    expect([pushWords(p), pushPath(p)]).toEqual([
      {
        title: "Waiting for your approval",
        body: "An application is waiting for you. Open it to review and approve.",
        tag: `approval:${ID}`,
      },
      `/approvals?request=${ID}`,
    ]);
  });
});

describe("the overflow push (NS-204 slice 2)", () => {
  it("encodes as its kind and a count only", () => {
    expect(encodePushPayload({ v: 1, kind: "approvals_waiting", more: 7 })).toBe(
      '{"v":1,"kind":"approvals_waiting","more":7}',
    );
  });

  it("refuses an id, a request kind, text, fractions and counts out of range", () => {
    const base = { v: 1, kind: "approvals_waiting", more: 3 };
    expect([
      encodePushPayload({ ...base, id: ID }),
      encodePushPayload({ ...base, request: "answer" }),
      encodePushPayload({ ...base, more: "3 at evil.example.com" }),
      encodePushPayload({ ...base, more: 2.5 }),
      encodePushPayload({ ...base, more: 0 }),
      encodePushPayload({ ...base, more: MAX_WAITING_MORE + 1 }),
    ]).toEqual([null, null, null, null, null, null]);
  });

  it("says how many more wait, in one replacing notification, and opens the Queue", () => {
    const one = { v: 1, kind: "approvals_waiting", more: 1 } as const;
    const many = { v: 1, kind: "approvals_waiting", more: 12 } as const;
    expect([pushWords(one), pushWords(many), pushPath(many)]).toEqual([
      {
        title: "Waiting for your approval",
        body: "1 more request is waiting in the Queue. Open it to review them.",
        tag: "approvals_waiting",
      },
      {
        title: "Waiting for your approval",
        body: "12 more requests are waiting in the Queue. Open it to review them.",
        tag: "approvals_waiting",
      },
      "/approvals",
    ]);
  });
});

const fresh = { v: 1, kind: "fresh_job", id: ID, age: 12, fit: 88 } as const;

describe("a fresh-job push (NS-199 item 1, SRC-015)", () => {
  it("encodes as its kind, the job's id, its age and its fit score only", () => {
    expect(encodePushPayload(fresh)).toBe(
      `{"v":1,"kind":"fresh_job","id":"${ID}","age":12,"fit":88}`,
    );
  });

  it("refuses a title, company, place or link riding along", () => {
    for (const extra of [
      { title: "Staff Engineer" },
      { company: "Acme" },
      { location: "Remote" },
      { url: "https://boards.greenhouse.io/acme/jobs/1" },
      { ats: "greenhouse" },
    ]) {
      expect(encodePushPayload({ ...fresh, ...extra })).toBeNull();
    }
  });

  it("refuses text, fractions and numbers out of range in place of its numbers", () => {
    for (const bad of [
      { age: "12 min ago" },
      { age: 12.5 },
      { age: -1 },
      { age: MAX_FRESH_AGE_MINUTES + 1 },
      { fit: "88" },
      { fit: 88.5 },
      { fit: -1 },
      { fit: 101 },
      { id: "https://evil.example.com" },
    ]) {
      expect(encodePushPayload({ ...fresh, ...bad })).toBeNull();
    }
  });

  it("stays under the size cap at its longest", () => {
    const json = encodePushPayload({ ...fresh, age: MAX_FRESH_AGE_MINUTES, fit: 100 });
    expect(Buffer.byteLength(json ?? "x".repeat(1000), "utf8")).toBeLessThanOrEqual(
      MAX_PUSH_PAYLOAD_BYTES,
    );
  });

  it("is worded with the feed line's own numbers, never the job's name", () => {
    expect(pushWords(fresh)).toEqual({
      title: "A fresh job fits you",
      body: "Posted 12 min ago · Fit 88. Open Northstar to see it.",
      tag: `fresh_job:${ID}`,
    });
    expect(pushWords({ ...fresh, age: 90 }).body).toBe(
      "Posted 1 h ago · Fit 88. Open Northstar to see it.",
    );
  });
});

describe("ageText (moved from packages/db, NS-199)", () => {
  it("says minutes under an hour, whole hours under two days, then whole days", () => {
    expect([ageText(0), ageText(59.9), ageText(60), ageText(47 * 60), ageText(72 * 60)]).toEqual([
      "0 min ago",
      "59 min ago",
      "1 h ago",
      "47 h ago",
      "3 days ago",
    ]);
  });
});

describe("the quick-items push (NS-353)", () => {
  it("is a count only, opening To approve with one replacing tag and no buttons", () => {
    const one = { v: 1, kind: "quick_items", count: 1 } as const;
    const many = { v: 1, kind: "quick_items", count: 4 } as const;
    expect([
      encodePushPayload(many),
      pushWords(one),
      pushWords(many).body,
      pushPath(many),
      pushActions(many),
    ]).toEqual([
      '{"v":1,"kind":"quick_items","count":4}',
      {
        title: "Quick items to approve",
        body: "1 quick item is waiting. Open Review.",
        tag: "quick_items",
      },
      "4 quick items are waiting. Open Review.",
      "/approvals",
      [],
    ]);
  });

  it("refuses a count out of range or any extra field", () => {
    expect([
      encodePushPayload({ v: 1, kind: "quick_items", count: 0 }),
      encodePushPayload({ v: 1, kind: "quick_items", count: 201 }),
      encodePushPayload({ v: 1, kind: "quick_items", count: 2, id: "x" }),
    ]).toEqual([null, null, null]);
  });
});
