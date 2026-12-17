import { describe, expect, it } from "vitest";
import { portalTenant } from "./generic-package.js";
import { hostedFormMatches, hostedPostingPath } from "./hosted-form.js";
import {
  ashbyApplyUrlOf,
  copilotFillAt,
  copilotUrlOf,
  genericApplyUrlOf,
  greenhouseSourceOf,
  handApplyUrlOf,
  headlessSendSite,
  liftHeadlessFreezeForTests,
  oracleApplyUrlOf,
  preparableKind,
} from "./preparable.js";

const gh = { ats: "greenhouse", url: "https://boards.greenhouse.io/acme/jobs/1", postingId: "1" };
const lever = { ats: "lever", url: "https://jobs.lever.co/acme/abc", postingId: "abc" };
const page = { ats: null, url: "https://careers.example.com/jobs/7", postingId: null };
const ASHBY_ID = "00000000-0000-4000-8000-000000000001";
const ashby = {
  ats: "ashby",
  url: `https://jobs.ashbyhq.com/globex/${ASHBY_ID}`,
  postingId: ASHBY_ID,
};

describe("preparableKind", () => {
  it("names a Greenhouse source with a posting id", () => {
    expect(preparableKind([gh])).toBe("greenhouse");
  });

  it("names nothing for a Greenhouse source without its posting id", () => {
    expect(preparableKind([{ ...gh, postingId: null }])).toBeNull();
  });

  it("names nothing for an ATS with no package step", () => {
    // Ashby left this list in NS-401 (Paul agreed on 2026-12-10): it goes to the general filler.
    for (const ats of ["lever", "smartrecruiters", "workable", "workday"]) {
      expect(preparableKind([{ ...lever, ats }])).toBeNull();
    }
  });

  it("sends an Ashby posting to the general filler, at its own application page (NS-401)", () => {
    expect([preparableKind([ashby]), genericApplyUrlOf([ashby])]).toEqual([
      "generic",
      `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`,
    ]);
  });

  it("keeps Greenhouse when a job has both a Greenhouse and an Ashby source", () => {
    expect([preparableKind([ashby, gh]), genericApplyUrlOf([ashby, gh])]).toEqual([
      "greenhouse",
      null,
    ]);
  });

  it("sends no job with an Ashby and another ATS source to the filler", () => {
    expect([preparableKind([ashby, lever]), genericApplyUrlOf([ashby, lever])]).toEqual([
      null,
      null,
    ]);
  });

  it("sends nothing when the job's Ashby sources name two companies' boards", () => {
    const copy = { ...ashby, url: `https://jobs.ashbyhq.com/initech/${ASHBY_ID}` };
    expect([genericApplyUrlOf([ashby, copy]), preparableKind([ashby, copy])]).toEqual([null, null]);
  });

  it("sends nothing when one of the job's Ashby sources isn't a posting it can read", () => {
    const board = { ...ashby, url: "https://jobs.ashbyhq.com/globex" };
    expect(genericApplyUrlOf([ashby, board])).toBeNull();
  });

  it("takes two Ashby sources naming the same posting as one page", () => {
    const again = { ...ashby, url: `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application` };
    expect(genericApplyUrlOf([ashby, again])).toBe(
      `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`,
    );
  });

  it("never sends a plain link on Ashby's shared host to the filler, as a feed item stores it", () => {
    const plain = {
      ats: null,
      url: `https://jobs.ashbyhq.com/globex/${ASHBY_ID}`,
      postingId: null,
    };
    expect([genericApplyUrlOf([plain]), preparableKind([plain])]).toEqual([null, null]);
  });

  it("takes an Ashby posting's page over a plain page on the same job", () => {
    expect(genericApplyUrlOf([page, ashby])).toBe(
      `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`,
    );
  });

  it("sends a job with no ATS whose page the filler may open to the Copilot (NS-477)", () => {
    expect(preparableKind([page])).toBe("by_hand");
  });

  it("names nothing for a no-ATS job whose only page is http or an address", () => {
    expect(preparableKind([{ ...page, url: "http://careers.example.com/jobs/7" }])).toBeNull();
    expect(preparableKind([{ ...page, url: "https://192.0.2.7/jobs/7" }])).toBeNull();
  });

  it("names Greenhouse when a job has both a Greenhouse and a Lever source", () => {
    expect(preparableKind([lever, gh])).toBe("greenhouse");
  });

  it("never sends a job with any ATS source to the filler", () => {
    expect(preparableKind([page, lever])).toBeNull();
    expect(genericApplyUrlOf([page, lever])).toBeNull();
  });

  it("names nothing for a page the caller may not open, as on a sign-in site", () => {
    const signIn = { ...page, url: "https://www.example.org/jobs/7" };
    const mayOpen = (url: string) => !url.startsWith("https://www.example.org/");
    expect([preparableKind([signIn], { mayOpen }), preparableKind([page], { mayOpen })]).toEqual([
      null,
      "by_hand",
    ]);
  });

  it("names nothing for a job with no sources", () => {
    expect(preparableKind([])).toBeNull();
  });
});

describe("greenhouseSourceOf", () => {
  it("picks the first Greenhouse source with a posting id", () => {
    const second = { ...gh, url: "https://boards.greenhouse.io/acme/jobs/2", postingId: "2" };
    expect(greenhouseSourceOf([lever, { ...gh, postingId: null }, second, gh])).toBe(second);
  });
});

describe("jobs Paul applies to himself (NS-393)", () => {
  const google = {
    ats: null,
    url: "https://www.google.com/about/careers/applications/jobs/results/1-engineer/",
    postingId: null,
  };
  const deloitte = {
    ats: null,
    url: "https://apply.deloitte.com/careers/JobDetail/x/1",
    postingId: null,
  };

  it("names a Google careers job by_hand", () => {
    expect(preparableKind([google])).toBe("by_hand");
  });

  it("names an Apple jobs posting by_hand, never the general filler's (NS-464)", () => {
    const apple = {
      ats: null,
      url: "https://jobs.apple.com/en-us/details/200648327/backend-software-engineer",
      postingId: null,
    };
    expect(preparableKind([apple])).toBe("by_hand");
  });

  it("never names Apple's job site as a career portal account (NS-464)", () => {
    expect(portalTenant("https://jobs.apple.com/en-us/details/1/backend-engineer")).toBeNull();
  });

  it("names a Deloitte job by_hand even when its site may not be opened", () => {
    expect(preparableKind([deloitte], { mayOpen: () => false })).toBe("by_hand");
  });

  it("names it by_hand ahead of another careers page on the same job", () => {
    expect(preparableKind([page, google])).toBe("by_hand");
  });

  it("still names Greenhouse first when the job also has a Greenhouse source", () => {
    expect(preparableKind([google, gh])).toBe("greenhouse");
  });

  it("never gives a by-hand site to the general filler", () => {
    expect(genericApplyUrlOf([google])).toBeNull();
    expect(genericApplyUrlOf([page, deloitte])).toBeNull();
  });
});

// A URL carrying a user name and password, set through the URL's own fields.
const withLogin = (url: string): string => {
  const u = new URL(url);
  u.username = "a";
  u.password = "b";
  return u.href;
};

describe("ashbyApplyUrlOf (NS-401)", () => {
  const page = (url: string, postingId: string | null = ASHBY_ID) =>
    ashbyApplyUrlOf({ ats: "ashby", url, postingId });

  it("builds the posting's application page from its posting URL, with or without /application", () => {
    const want = `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`;
    expect([
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}`),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID.toUpperCase()}?src=x`),
    ]).toEqual([want, want, want]);
  });

  it("names no page off Ashby's host, on http or another port, or with credentials", () => {
    expect([
      page(`https://ashbyhq.com/globex/${ASHBY_ID}`),
      page(`https://jobs.ashbyhq.com.example.com/globex/${ASHBY_ID}`),
      page(`http://jobs.ashbyhq.com/globex/${ASHBY_ID}`),
      page(`https://jobs.ashbyhq.com:8443/globex/${ASHBY_ID}`),
      page(withLogin(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}`)),
    ]).toEqual([null, null, null, null, null]);
  });

  it("names no page when the URL's posting isn't the source's, or the path holds more", () => {
    const other = "00000000-0000-4000-8000-000000000002";
    expect([
      page(`https://jobs.ashbyhq.com/globex/${other}`),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application/extra`),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}/other`),
      page("https://jobs.ashbyhq.com/globex"),
      page(`https://jobs.ashbyhq.com/glo%20bex/${ASHBY_ID}`),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}`, "not-a-uuid"),
      page(`https://jobs.ashbyhq.com/globex/${ASHBY_ID}`, null),
    ]).toEqual([null, null, null, null, null, null, null]);
  });

  it("names no page for a source of another ATS", () => {
    expect(
      ashbyApplyUrlOf({
        ats: "lever",
        url: `https://jobs.ashbyhq.com/globex/${ASHBY_ID}`,
        postingId: ASHBY_ID,
      }),
    ).toBeNull();
  });
});

describe("Oracle postings (NS-391 slice 4b)", () => {
  const oracle = {
    ats: null,
    url: "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001",
    postingId: null,
  };

  it("names an Oracle posting with no ATS source, never the general filler's page", () => {
    expect([
      preparableKind([oracle]),
      oracleApplyUrlOf([oracle]),
      genericApplyUrlOf([oracle]),
    ]).toEqual(["by_hand", oracle.url, null]);
  });

  it("keeps the Oracle posting when the job also has a plain careers page", () => {
    expect([preparableKind([page, oracle]), genericApplyUrlOf([page, oracle])]).toEqual([
      "by_hand",
      null,
    ]);
  });

  it("names no Oracle posting on a job with a job site's source", () => {
    expect([oracleApplyUrlOf([oracle, lever]), preparableKind([oracle, lever])]).toEqual([
      null,
      null,
    ]);
  });

  it("keeps Greenhouse when a job also has an Oracle posting", () => {
    expect(preparableKind([oracle, gh])).toBe("greenhouse");
  });

  it("names nothing when the Oracle site's terms forbid opening it", () => {
    expect(preparableKind([oracle], { mayOpen: () => false })).toBeNull();
  });

  it("routes the exact branded board through the same Oracle tenant and approval", () => {
    const branded = {
      ...oracle,
      url: "https://careers.americanexpress.com/en/sites/CX_1/job/1001/?job=999#apply",
    };
    const canonical = oracle.url.replace("acme.", "egug.");
    const sources = [page, branded, { ...oracle, url: canonical }];
    expect(oracleApplyUrlOf([branded])).toBe(canonical);
    expect(oracleApplyUrlOf(sources)).toBe(canonical);
    expect(preparableKind(sources)).toBe("by_hand");
    expect(copilotUrlOf(sources)).toBe(canonical);
    expect(preparableKind(sources, { mayOpen: (url) => url !== canonical })).toBeNull();
    expect(genericApplyUrlOf(sources)).toBeNull();
    expect(portalTenant(branded.url)).toBeNull();
  });

  it("keeps conflicting postings and unbound board links out of both submission paths", () => {
    const url = oracle.url.replace(".fa.us2.", ".fa.");
    const source = { ...oracle, url };
    expect(preparableKind([source])).toBe("by_hand");
    for (const other of [
      { ...source, url: url.replace("1001", "2001") },
      { ...source, url: url.replace("acme", "other") },
      { ...source, url: url.replace("CX_1", "CX_2") },
      { ...source, postingId: "2001" },
      { ...source, url: "https://careers.americanexpress.com/en/sites/CX_2/job/1001" },
    ]) {
      const sources = [page, source, other];
      expect(oracleApplyUrlOf(sources)).toBeNull();
      expect(genericApplyUrlOf(sources)).toBeNull();
      expect(preparableKind(sources)).toBeNull();
    }
  });
});

it("keeps a Workday requisition on its approved site and removes referral parameters", () => {
  const url =
    "https://acme.wd5.myworkdayjobs.com/en-US/External/job/US---City/Engineer_REF123/apply";
  const source = { ats: "workday", postingId: "REF123", url: `${url}?share_id=example` };
  expect(genericApplyUrlOf([source])).toBe(url);
  expect(genericApplyUrlOf([source, { ...source, url: url.replace("acme", "other") }])).toBeNull();
  expect(genericApplyUrlOf([source, { ...source, url: url.replace("123", "124") }])).toBeNull();
});

describe("hosted applications", () => {
  const id = "00000000-0000-4000-8000-000000000011";
  it.each([
    {
      ats: "lever",
      postingId: id,
      url: `https://jobs.lever.co/globex/${id}`,
      suffix: "/apply",
      kind: "generic",
    },
    {
      ats: "lever",
      postingId: id,
      url: `https://jobs.eu.lever.co/globex/${id}`,
      suffix: "/apply",
      kind: "generic",
    },
    {
      ats: "workable",
      postingId: "globex/A210",
      url: "https://apply.workable.com/globex/j/A210",
      suffix: "/apply/",
      // Workable has no proven receipt: its job goes to the Copilot (NS-477).
      kind: "by_hand",
    },
  ])("checks posting identity and canonicalizes $url", ({ suffix, kind, ...source }) => {
    const apply = source.url + suffix;
    const sources = [source, { ...source, url: `${apply}?utm_source=jobs#apply` }, page];
    expect(genericApplyUrlOf(sources)).toBe(apply);
    expect(preparableKind(sources)).toBe(kind);
    expect(preparableKind(sources, { mayOpen: () => false })).toBeNull();
    expect(portalTenant(apply)).toBeNull();
    expect(hostedPostingPath(apply)).toBe(new URL(source.url).pathname);
    expect(hostedFormMatches(apply, apply)).toBe(true);
    for (const url of [
      `${apply}?org=other`,
      `${apply}#other`,
      apply.replace("globex", "other"),
      `${apply}x`,
    ]) {
      expect(hostedFormMatches(apply, url)).toBe(false);
    }
    const other = { ...source, url: source.url.replace("globex", "other") };
    expect(genericApplyUrlOf([source, other])).toBeNull();
    expect(genericApplyUrlOf([source, ashby])).toBeNull();
    for (const bad of [
      { ...source, postingId: `${source.postingId}0` },
      { ...source, ats: null },
      { ...source, url: `${source.url}/more` },
      { ...source, url: source.url.replace("https", "http") },
      { ...source, url: source.url.replace(".co/", ".co./").replace(".com/", ".com./") },
    ])
      expect(genericApplyUrlOf([bad])).toBeNull();
  });
});

describe("headless sending on four job sites only (NS-477)", () => {
  it("sends headless only on Ashby's host and a hosted Lever posting", () => {
    expect(
      [
        `https://jobs.ashbyhq.com/globex/${ASHBY_ID}/application`,
        "https://jobs.lever.co/globex/abc/apply",
        "https://jobs.eu.lever.co/globex/abc/apply",
        "https://apply.workable.com/globex/j/A210/apply/",
        "https://acme.wd5.myworkdayjobs.com/en-US/External/job/X_REF1/apply",
        "https://careers.example.com/jobs/7",
        "http://jobs.ashbyhq.com/globex",
      ].map(headlessSendSite),
    ).toEqual([true, true, true, false, false, false, false]);
  });

  it("names a career site's page as the Copilot's and keeps Ashby's headless", () => {
    expect([copilotUrlOf([page]), copilotUrlOf([ashby]), copilotUrlOf([gh])]).toEqual([
      page.url,
      null,
      null,
    ]);
  });

  it("names a Workday requisition as the Copilot's page", () => {
    const url =
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/US---City/Engineer_REF123/apply";
    const source = { ats: "workday", postingId: "REF123", url };
    expect([copilotUrlOf([source]), preparableKind([source])]).toEqual([url, "by_hand"]);
  });

  it("takes a by-hand site's posting before a Copilot page", () => {
    const google = { ats: null, url: "https://careers.google.com/jobs/results/1", postingId: null };
    expect([handApplyUrlOf([google, page]), handApplyUrlOf([page])]).toEqual([
      google.url,
      page.url,
    ]);
  });

  it("decides a Copilot page by the terms check alone, never the filler's account checks", () => {
    const mayOpen = () => false;
    expect([
      preparableKind([page], { mayOpen, allowsVisit: () => true }),
      preparableKind([page], { mayOpen: () => true, allowsVisit: () => false }),
    ]).toEqual(["by_hand", null]);
  });
});

describe("SmartRecruiters jobs go to the Copilot with no fill (NS-488)", () => {
  const sr = {
    ats: "smartrecruiters",
    url: "https://jobs.smartrecruiters.com/Initech/1001-platform-engineer",
    postingId: "1001",
  };
  const posting = "https://jobs.smartrecruiters.com/Initech/1001";

  it("prepares a SmartRecruiters posting by hand at its own posting page", () => {
    expect([preparableKind([sr]), copilotUrlOf([sr]), handApplyUrlOf([sr])]).toEqual([
      "by_hand",
      posting,
      posting,
    ]);
  });

  it("reads a careers. link and a board's copy of the same posting as one page", () => {
    const careers = { ...sr, url: "https://careers.smartrecruiters.com/Initech/1001" };
    const board = { ...sr, url: posting };
    expect(copilotUrlOf([careers, board, page])).toBe(posting);
  });

  it("prepares nothing for two postings, a mismatched id, a non-posting page or another ATS", () => {
    const other = { ...sr, url: "https://jobs.smartrecruiters.com/Globex/2002", postingId: "2002" };
    expect(
      [
        [sr, other],
        [{ ...sr, postingId: "1002" }],
        [{ ...sr, url: "https://jobs.smartrecruiters.com/Initech" }],
        [{ ...sr, url: "https://jobs.smartrecruiters.com/Initech/1001/apply" }],
        [{ ...sr, url: "http://jobs.smartrecruiters.com/Initech/1001" }],
        [{ ...sr, url: "https://evil.example.com/Initech/1001" }],
        [sr, lever],
      ].map((sources) => [preparableKind(sources), copilotUrlOf(sources)]),
    ).toEqual(Array(7).fill([null, null]));
  });

  it("never offers the extension's fill on SmartRecruiters' hosts", () => {
    expect(
      [
        posting,
        "https://careers.smartrecruiters.com/Initech/1001",
        "https://jobs.smartrecruiters.com./Initech/1001",
      ].map(copilotFillAt),
    ).toEqual([null, null, null]);
  });

  it("keeps SmartRecruiters unpreparable while a test lifts the freeze", () => {
    const restore = liftHeadlessFreezeForTests();
    try {
      expect([preparableKind([sr]), copilotUrlOf([sr])]).toEqual([null, null]);
    } finally {
      restore();
    }
  });

  it("leaves a SmartRecruiters posting out when its terms check refuses it", () => {
    expect(preparableKind([sr], { allowsVisit: () => false })).toBeNull();
  });
});
