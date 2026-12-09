import { describe, expect, it } from "vitest";
import { VaultSecret } from "../../vault/secret.js";
import { type AccountPorts, runAccountSteps } from "./run.js";
import {
  answerOf,
  CREATE_ACCOUNT,
  FORGOT_PASSWORD,
  SIGN_IN,
  SIGN_IN_CHOICE,
} from "./test/workday-recorded.js";
import { collectWorkdayView, type ViewItem, type WorkdayRoot } from "./workday.js";
import {
  createWorkdaySite,
  noticeKind,
  type WorkdayLocator,
  type WorkdayPage,
} from "./workday-site.js";

// The Workday site port (NS-322 slice 3b) on a fake page that moves between the recorded views
// as their openers are pressed, and logs every action. Values are synthetic.

const HOST = "acme.wd5.myworkdayjobs.com";
const URL_ON_SITE = `https://${HOST}/External`;
const EMAIL = "paul+ns-acme01@example.com";
const PASSWORD = "Synthetic-Password-1!";
const NOTICE = "By creating an account you agree to the candidate terms (synthetic).";

type State = "none" | "choice" | "sign_in" | "forgot" | "create" | "after";

type FakeOptions = {
  start?: State;
  url?: string;
  notice?: string;
  // The browser's own count for a selector, where it differs from the reader's.
  counts?: Record<string, number>;
  // A field whose typed value doesn't read back.
  dropValue?: string;
  // A view's items changed (a challenge, a second control).
  items?: (state: State, items: ViewItem[]) => ViewItem[];
  challenge?: boolean;
  // The notice text shown on the second read and after (a page that changed it).
  noticeLater?: string;
  // The page leaves the tenant's host after this many fills.
  leaveAfterFills?: number;
  // Where an opener leads, where it differs from the recorded flow; "stay" changes nothing.
  leads?: Record<string, State | "stay">;
  // Items the view gains once the box is ticked.
  afterTick?: ViewItem[];
};

function fakePage(options: FakeOptions = {}) {
  let state: State = options.start ?? "none";
  const log: string[] = [];
  const values: Record<string, string> = {};
  let ticked = false;
  let noticeReads = 0;
  let fills = 0;
  const recorded: Record<State, (() => ViewItem[]) | null> = {
    none: null,
    choice: SIGN_IN_CHOICE,
    sign_in: SIGN_IN,
    forgot: FORGOT_PASSWORD,
    create: CREATE_ACCOUNT,
    after: null,
  };
  const answer = () => {
    const make = recorded[state];
    if (!make) return null;
    let items = options.items ? options.items(state, make()) : make();
    if (ticked) {
      items = items.map((i) =>
        i.marker === "createAccountCheckbox" ? { ...i, checked: true } : i,
      );
      items = [...items, ...(options.afterTick ?? [])];
    }
    return answerOf(items, options.challenge ? { challenge: 1 } : {});
  };
  // Where each opener leads.
  const leads: Record<string, State> = {
    utilityButtonSignIn: "choice",
    SignInWithEmailButton: "sign_in",
    createAccountLink: "create",
    forgotPasswordLink: "forgot",
    signInLink: "sign_in",
    click_filter: "after",
  };
  const markerOf = (selector: string) => /data-automation-id="([^"]+)"/.exec(selector)?.[1] ?? "";
  const locator = (selector: string, index = 0): WorkdayLocator => {
    const marker = markerOf(selector);
    const scoped = selector.startsWith('[role="dialog"]');
    return {
      async count() {
        const override = options.counts?.[selector];
        if (override !== undefined) return override;
        if (selector === ":root") return 1;
        // The page's own "Sign In" sits outside the dialog, always there.
        if (marker === "utilityButtonSignIn") return scoped ? 0 : 1;
        const a = answer();
        return a ? a.items.filter((i) => i.marker === marker).length : 0;
      },
      nth: (i) => locator(selector, i),
      async fill(value) {
        log.push(`fill:${marker}`);
        values[marker] = value;
        fills++;
      },
      async inputValue() {
        return marker === options.dropValue ? "" : (values[marker] ?? "");
      },
      async click() {
        log.push(`click:${marker}`);
        const to = options.leads?.[marker] ?? leads[marker];
        if (to && to !== "stay") state = to;
      },
      async check() {
        log.push(`check:${marker}`);
        ticked = true;
      },
      async isChecked() {
        return ticked;
      },
      async innerText() {
        log.push(`read:${marker}:${index}`);
        noticeReads++;
        if (noticeReads > 1 && options.noticeLater !== undefined) return options.noticeLater;
        return options.notice ?? NOTICE;
      },
      async evaluate<R>(fn: (root: WorkdayRoot) => R): Promise<R> {
        // The real reader is what runs in the page.
        if (fn !== (collectWorkdayView as unknown)) throw new Error("not the reader");
        return answer() as R;
      },
    };
  };
  const page: WorkdayPage = {
    url: () =>
      options.leaveAfterFills !== undefined && fills >= options.leaveAfterFills
        ? "https://elsewhere.example.com/login"
        : (options.url ?? URL_ON_SITE),
    locator: (selector) => locator(selector),
    async waitForTimeout() {},
  };
  return { page, log, values, state: () => state };
}

const siteOn = (page: WorkdayPage) => createWorkdaySite({ page, host: HOST, tenantLabel: "Acme" });
const secret = () => new VaultSecret(PASSWORD);

describe("createWorkdaySite", () => {
  it("opens sign-up through the recorded openers and reads its terms notice", async () => {
    const fake = fakePage();
    const answer = await siteOn(fake.page).openSignUp();
    expect([answer, fake.log]).toEqual([
      {
        ok: true,
        value: {
          notices: [
            {
              id: "createAccountCheckbox",
              kind: "terms",
              required: false,
              tickAllowed: true,
              url: URL_ON_SITE,
              text: NOTICE,
            },
          ],
        },
      },
      [
        "click:utilityButtonSignIn",
        "click:SignInWithEmailButton",
        "click:createAccountLink",
        "read:richText:1",
      ],
    ]);
  });

  it("never presses a third-party sign-in on the way", async () => {
    const fake = fakePage();
    await siteOn(fake.page).openSignUp();
    expect(fake.log.filter((l) => /Google|LinkedIn/.test(l))).toEqual([]);
  });

  it("fills sign-up, ticks the answered box, presses the shown target and hands the rest off", async () => {
    const fake = fakePage({ start: "create" });
    const site = siteOn(fake.page);
    await site.openSignUp();
    const answer = await site.submitSignUp({
      email: EMAIL,
      password: secret(),
      tick: ["createAccountCheckbox"],
    });
    expect([answer, fake.log]).toEqual([
      { ok: false, unknown: true },
      [
        "read:richText:1",
        "fill:email",
        "fill:password",
        "fill:verifyPassword",
        "read:richText:1",
        "check:createAccountCheckbox",
        "click:click_filter",
      ],
    ]);
  });

  it("ticks nothing and presses nothing when the notice changed since it was kept", async () => {
    const fake = fakePage({ start: "create", noticeLater: "Different terms (synthetic)." });
    const site = siteOn(fake.page);
    await site.openSignUp();
    const answer = await site.submitSignUp({
      email: EMAIL,
      password: secret(),
      tick: ["createAccountCheckbox"],
    });
    expect([answer, fake.log.filter((l) => /^(check|click):/.test(l))]).toEqual([
      { ok: false, unknown: true },
      [],
    ]);
  });

  it("ticks nothing when asked before any notice was read", async () => {
    const fake = fakePage({ start: "create" });
    const answer = await siteOn(fake.page).submitSignUp({
      email: EMAIL,
      password: secret(),
      tick: ["createAccountCheckbox"],
    });
    expect([answer, fake.log.some((l) => l.startsWith("check:"))]).toEqual([
      { ok: false, unknown: true },
      false,
    ]);
  });

  it("reads no notice when the browser counts more notices than the reader saw", async () => {
    const fake = fakePage({
      start: "create",
      counts: { '[role="dialog"] [data-automation-id="richText"]': 3 },
    });
    const answer = await siteOn(fake.page).openSignUp();
    expect([answer, fake.log.some((l) => l.startsWith("read:"))]).toEqual([
      { ok: false, unknown: true },
      false,
    ]);
  });

  it("stops typing and presses nothing once the page leaves the tenant's host", async () => {
    const fake = fakePage({ start: "sign_in", leaveAfterFills: 1 });
    const answer = await siteOn(fake.page).signIn({ email: EMAIL, password: secret() });
    expect([answer, fake.log, fake.values]).toEqual([
      { ok: false, unknown: true },
      ["fill:email"],
      { email: EMAIL },
    ]);
  });

  it("leaves the box unticked when the engine didn't keep its notice", async () => {
    const fake = fakePage({ start: "create" });
    await siteOn(fake.page).submitSignUp({ email: EMAIL, password: secret(), tick: [] });
    expect(fake.log.some((l) => l.startsWith("check:"))).toBe(false);
  });

  it("types the password only into the password fields, and never the robots-only field", async () => {
    const fake = fakePage({ start: "create" });
    await siteOn(fake.page).submitSignUp({ email: EMAIL, password: secret(), tick: [] });
    expect(fake.values).toEqual({ email: EMAIL, password: PASSWORD, verifyPassword: PASSWORD });
  });

  it("presses nothing when a typed value doesn't read back", async () => {
    const fake = fakePage({ start: "create", dropValue: "verifyPassword" });
    const answer = await siteOn(fake.page).submitSignUp({
      email: EMAIL,
      password: secret(),
      tick: [],
    });
    expect([answer, fake.log.includes("click:click_filter")]).toEqual([
      { ok: false, unknown: true },
      false,
    ]);
  });

  it("acts on nothing off the tenant's own host", async () => {
    const fake = fakePage({ start: "create", url: "https://other.example.com/External" });
    const answer = await siteOn(fake.page).submitSignUp({
      email: EMAIL,
      password: secret(),
      tick: [],
    });
    expect([answer, fake.log]).toEqual([{ ok: false, unknown: true }, []]);
  });

  it("hands a challenge in the dialog to Paul without typing", async () => {
    const fake = fakePage({ start: "sign_in", challenge: true });
    const answer = await siteOn(fake.page).signIn({ email: EMAIL, password: secret() });
    expect([answer, fake.log]).toEqual([{ ok: false, challenge: "captcha" }, []]);
  });

  it("presses nothing when the browser counts the press target twice", async () => {
    const fake = fakePage({
      start: "sign_in",
      counts: { '[role="dialog"] [data-automation-id="click_filter"]': 2 },
    });
    const answer = await siteOn(fake.page).signIn({ email: EMAIL, password: secret() });
    expect([answer, fake.log.includes("click:click_filter")]).toEqual([
      { ok: false, unknown: true },
      false,
    ]);
  });

  it("refuses a view with a control it doesn't know, before typing", async () => {
    const fake = fakePage({
      start: "sign_in",
      items: (_state, items) => [
        ...items,
        { ...items[0], tag: "input", type: "text", marker: "middleName" } as ViewItem,
      ],
    });
    const answer = await siteOn(fake.page).signIn({ email: EMAIL, password: secret() });
    expect([answer, fake.log]).toEqual([{ ok: false, unknown: true }, []]);
  });

  it("signs in with the email and password, then hands the unrecorded result off", async () => {
    const fake = fakePage({ start: "choice" });
    const answer = await siteOn(fake.page).signIn({ email: EMAIL, password: secret() });
    expect([answer, fake.log]).toEqual([
      { ok: false, unknown: true },
      ["click:SignInWithEmailButton", "fill:email", "fill:password", "click:click_filter"],
    ]);
  });

  it("asks for a reset with the email alone", async () => {
    const fake = fakePage({ start: "sign_in" });
    const answer = await siteOn(fake.page).requestReset(EMAIL);
    expect([answer, fake.log, fake.values]).toEqual([
      { ok: false, unknown: true },
      ["click:forgotPasswordLink", "fill:email", "click:click_filter"],
      { email: EMAIL },
    ]);
  });

  it("acts on nothing for the steps whose pages aren't recorded yet", async () => {
    const fake = fakePage({ start: "sign_in" });
    const site = siteOn(fake.page);
    const held = { reveal: () => "123456" };
    const answers = [
      await site.finishReset({ secret: held, kind: "code", password: secret() }),
      await site.enterVerification({ secret: held, kind: "code" }),
      await site.resend(),
    ];
    expect([answers, fake.log]).toEqual([
      [
        { ok: false, unknown: true },
        { ok: false, unknown: true },
        { ok: false, unknown: true },
      ],
      [],
    ]);
  });

  it("marks an empty notice as unclassified, so a required box is never ticked on it", async () => {
    const fake = fakePage({ start: "create", notice: "   " });
    const answer = await siteOn(fake.page).openSignUp();
    expect(answer.ok && answer.value.notices.map((n) => n.kind)).toEqual([null]);
  });

  it("names no verification sender, so every email check is Paul's until one is recorded", () => {
    const site = siteOn(fakePage().page);
    expect([site.senderDomains, site.linkHosts]).toEqual([[], []]);
  });

  it("takes a new account through the engine to a sent sign-up, then hands it to Paul", async () => {
    const fake = fakePage();
    const moves: string[] = [];
    let status = "none";
    const ports: AccountPorts = {
      readTenant: async () => ({
        status: status as "none",
        email: EMAIL,
        paulOwned: false,
        startedByClaim: null,
        startClaimLive: false,
        hasPassword: false,
      }),
      beginCreation: async () => {
        status = "creating";
        return { won: true };
      },
      move: async (from, to, reason) => {
        moves.push(`${from}>${to}:${reason}`);
        status = to;
        return true;
      },
      accountCreateOn: async () => true,
      newAccountsToday: async () => 0,
      newPassword: () => secret(),
      sealPassword: async () => {
        fake.log.push("seal");
        return true;
      },
      openPassword: async () => null,
      consentPolicy: async () => "auto",
      recordConsent: async () => {
        fake.log.push("consent");
        return true;
      },
      verification: {
        open: async () => ({ ok: false, reason: "not_connected" }),
        wait: async () => ({ status: "closed", windowId: "w" }),
      },
      site: siteOn(fake.page),
    };
    const outcome = await runAccountSteps(ports, {
      candidateId: "c1",
      claimId: "claim-1",
      account: { tenantKey: "workday:acme", mode: "create", email: EMAIL, noticeSha256: null },
    });
    expect([outcome, moves, fake.log.slice(0, 2), fake.log.at(-1)]).toEqual([
      { kind: "needs_human", reason: "page_changed" },
      ["creating>needs_human:page_changed"],
      ["seal", "click:utilityButtonSignIn"],
      "click:click_filter",
    ]);
  });

  it("presses nothing when the view changed after the box was ticked", async () => {
    const fake = fakePage({
      start: "create",
      afterTick: [
        {
          tag: "input",
          type: "checkbox",
          marker: "marketingOptIn",
          name: "",
          role: "",
          required: false,
          checked: false,
          editable: false,
          visible: true,
        },
      ],
    });
    const site = siteOn(fake.page);
    await site.openSignUp();
    await site.submitSignUp({ email: EMAIL, password: secret(), tick: ["createAccountCheckbox"] });
    expect(fake.log.includes("click:click_filter")).toBe(false);
  });

  it("never presses a Sign In that sits inside a dialog", async () => {
    const fake = fakePage({
      counts: { '[role="dialog"] [data-automation-id="utilityButtonSignIn"]': 1 },
    });
    expect([await siteOn(fake.page).openSignUp(), fake.log]).toEqual([
      { ok: false, unknown: true },
      [],
    ]);
  });

  it("gives up after one press when the view never changes", async () => {
    const fake = fakePage({ leads: { utilityButtonSignIn: "stay" } });
    expect([await siteOn(fake.page).openSignUp(), fake.log]).toEqual([
      { ok: false, unknown: true },
      ["click:utilityButtonSignIn"],
    ]);
  });

  it("presses at most three openers before giving up", async () => {
    // A page whose "Create Account" leads back to the sign-in choice, round and round.
    const fake = fakePage({ start: "choice", leads: { createAccountLink: "choice" } });
    expect([
      await siteOn(fake.page).openSignUp(),
      fake.log.filter((l) => l.startsWith("click:")),
    ]).toEqual([
      { ok: false, unknown: true },
      ["click:SignInWithEmailButton", "click:createAccountLink", "click:SignInWithEmailButton"],
    ]);
  });
});

describe("noticeKind", () => {
  it("reads a notice by fixed words: marketing first, then terms or privacy, else unknown", () => {
    expect([
      noticeKind("I agree to the candidate terms and privacy policy."),
      noticeKind("Send me job alerts and the newsletter, and I agree to the terms."),
      noticeKind("Please read carefully."),
    ]).toEqual(["terms", "marketing", null]);
  });
});
