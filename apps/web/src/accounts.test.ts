import { describe, expect, it } from "vitest";
import {
  ACCOUNT_STATUSES,
  ACCOUNT_WORDS,
  AccountsBody,
  accountRows,
  ConsentsBody,
  MARK_INTRO,
  MARKETING_NOTE,
  markProblem,
  markWords,
  NOT_SAVED,
  noticeRows,
  POLICY_WORDS,
  YOUR_OWN_WORDS,
} from "./accounts";

// Settings → Accounts (NS-198): the plain logic behind the page. Synthetic tenants only.

describe("accountRows", () => {
  it("shows each tenant's key, ATS, status in words and days, never an email or password", () => {
    const parsed = AccountsBody.parse({
      items: [
        {
          tenantKey: "workday:globex",
          ats: "workday",
          status: "needs_human",
          createdAt: "2026-11-25T12:00:00.000Z",
          changedAt: null,
          paulOwned: false,
          // A read that carried more must not put it on the page.
          accountEmail: "applicant@example.com",
          password: "not-a-real-password",
        },
      ],
    });
    const rows = accountRows(parsed.items);
    expect(rows).toEqual([
      {
        key: "workday:globex",
        ats: "workday",
        status: "Needs you",
        created: "Nov 25, 2026",
        changed: "not changed since",
        added: "Made Nov 25, 2026",
        mine: false,
        reveal: true,
      },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/applicant@|not-a-real-password/);
  });

  it("offers Reveal password only where Northstar saved one (#794)", () => {
    const row = (hasPassword: boolean, paulOwned = false) =>
      accountRows(
        AccountsBody.parse({
          items: [
            {
              tenantKey: "workday:globex",
              ats: "workday",
              status: "none",
              createdAt: "2026-11-25T12:00:00.000Z",
              changedAt: null,
              paulOwned,
              hasPassword,
            },
          ],
        }).items,
      )[0]?.reveal;
    expect([row(true), row(false), row(true, true)]).toEqual([true, false, false]);
  });

  it("says when an account last changed", () => {
    const rows = accountRows(
      AccountsBody.parse({
        items: [
          {
            tenantKey: "workday:globex",
            ats: "workday",
            status: "active",
            createdAt: "2026-11-20T12:00:00.000Z",
            changedAt: "2026-11-22T08:00:00.000Z",
            paulOwned: false,
          },
        ],
      }).items,
    );
    expect([rows[0]?.status, rows[0]?.changed]).toEqual(["Ready", "changed Nov 22, 2026"]);
  });

  it("never says tenant, consent, ATS or employer account in what the page shows", () => {
    const shown = [
      ...Object.values(ACCOUNT_WORDS),
      ...Object.values(POLICY_WORDS),
      MARKETING_NOTE,
      YOUR_OWN_WORDS,
      MARK_INTRO,
      ...["marked", "already_marked", "not_an_account_site", "no_contact"].map(markWords),
      markWords("already_started"),
    ].join(" ");
    expect(/\btenants?\b|\bconsent|\bATS\b|employer account/i.test(shown)).toBe(false);
  });

  it("reads Paul's own account as his, whatever its stored status, with nothing to reveal", () => {
    const [row] = accountRows(
      AccountsBody.parse({
        items: [
          {
            tenantKey: "workday:globex",
            ats: "workday",
            status: "needs_human",
            createdAt: "2026-11-25T12:00:00.000Z",
            changedAt: "2026-11-25T12:00:00.000Z",
            paulOwned: true,
          },
        ],
      }).items,
    );
    expect([row?.status, row?.added, row?.mine]).toEqual([
      "Your own account. Northstar won't make one here.",
      "You told Northstar on Nov 25, 2026",
      true,
    ]);
  });

  it("has words for every account status", () => {
    expect(ACCOUNT_STATUSES.every((s) => ACCOUNT_WORDS[s].length > 0)).toBe(true);
  });

  it("refuses a status it has no words for", () => {
    const r = AccountsBody.safeParse({
      items: [
        {
          tenantKey: "workday:globex",
          ats: "workday",
          status: "suspended",
          createdAt: "2026-11-25T12:00:00.000Z",
          changedAt: null,
        },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe("noticeRows", () => {
  const notice = {
    recordId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
    tenantKey: "workday:globex",
    kind: "privacy",
    noticeUrl: "https://globex.example.com/privacy",
    acceptedAt: "2026-11-25T12:00:00.000Z",
  };

  it("shows the tenant, the kind in words, the https link and the day", () => {
    expect(noticeRows(ConsentsBody.parse({ items: [notice] }).items)).toEqual([
      {
        recordId: notice.recordId,
        tenant: "workday:globex",
        kind: "Privacy notice",
        link: "https://globex.example.com/privacy",
        accepted: "Nov 25, 2026",
      },
    ]);
  });

  it("drops a link that isn't https rather than linking it", () => {
    const rows = noticeRows([{ ...notice, noticeUrl: "javascript:alert(1)" }]);
    expect(rows[0]?.link).toBeNull();
  });
});

describe("Paul's own-account mark (NS-322 slice 5)", () => {
  it("words each of the API's answers", () => {
    expect(
      ["marked", "already_marked", "not_an_account_site", "no_contact"].map(markWords),
    ).toEqual([
      "Saved. Northstar won't make an account on that site.",
      "Saved already. Northstar won't make an account on that site.",
      "That link isn't a Workday job site. For now, Northstar only makes accounts on Workday sites.",
      "Add your contact details first, then try again.",
    ]);
  });

  it("words a site Northstar already started an account on", () => {
    expect(markWords("already_started")).toBe(
      "Northstar already started an account on that site. It is in the list above.",
    );
  });

  it("says not saved for an answer it has no words for, never the code", () => {
    expect([markWords("unavailable"), markWords("")]).toEqual([NOT_SAVED, NOT_SAVED]);
  });

  it("asks for a link before sending an empty one or one over 2,000 characters", () => {
    expect([
      markProblem("   "),
      markProblem(`https://acme.wd5.myworkdayjobs.com/${"a".repeat(2000)}`),
      markProblem(" https://acme.wd5.myworkdayjobs.com/External "),
    ]).toEqual([
      "Paste a link to the job site first.",
      "That link is too long. Copy the site's address again.",
      null,
    ]);
  });
});
