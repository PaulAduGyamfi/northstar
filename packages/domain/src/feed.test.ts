import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES } from "./application-status.js";
import { FEED_HIDDEN_TYPES, FEED_TYPES, type FeedEvent, feedLine } from "./feed.js";

const ev = (type: string, payload: Record<string, unknown> = {}, over: Partial<FeedEvent> = {}) =>
  ({ type, actor: "system", reason: "", payload, ...over }) satisfies FeedEvent;

describe("feedLine: verification windows (NS-151)", () => {
  const p = { tenant: "Acme", ats: "Workday", purpose: "sign_up" };

  it("names the employer for each outcome, never the job site's software (NS-328 slice 4j)", () => {
    expect(feedLine(ev("verification.verified", p))).toBe("Verified email for Acme");
    expect(feedLine(ev("verification.resend", p))).toBe("Sent the email code again for Acme");
    expect(feedLine(ev("verification.needs_human", p))).toBe(
      "Couldn't verify email for Acme: finish it yourself",
    );
  });

  it("never shows a tenant that isn't a plain name", () => {
    expect(feedLine(ev("verification.verified", { ...p, tenant: "<img src=x>" }))).toBe(
      "Verified email for an employer account",
    );
    expect(feedLine(ev("verification.verified", { ...p, ats: "482913 is your code: x" }))).toBe(
      "Verified email for Acme",
    );
  });
});

describe("feedLine: human handoffs (NS-121)", () => {
  it("says which kind of form needs Paul's hands, and why", () => {
    expect(feedLine(ev("handoff.opened", { ats: "greenhouse", reason: "captcha" }))).toBe(
      "Finish it yourself: the company's job site stopped at a CAPTCHA",
    );
    expect(feedLine(ev("handoff.opened", { ats: "ashby", reason: "login" }))).toBe(
      "Finish it yourself: the company's job site stopped at a sign-in",
    );
  });

  it("says a handoff for required fields stopped at a question, not a check (NS-361)", () => {
    expect(feedLine(ev("handoff.opened", { reason: "unmapped_required" }))).toBe(
      "Finish it yourself: a form stopped at a required question it can't answer",
    );
  });

  it("says what Paul did with a handoff", () => {
    expect(feedLine(ev("handoff.resolved", { outcome: "submitted" }, { actor: "user" }))).toBe(
      "You finished an application by hand",
    );
    expect(feedLine(ev("handoff.resolved", { outcome: "gave_up" }, { actor: "user" }))).toBe(
      "You set an application aside after a challenge",
    );
  });

  it("falls back to plain words for an unknown ATS or reason", () => {
    expect(feedLine(ev("handoff.opened", {}))).toBe(
      "Finish it yourself: a form stopped at a check",
    );
  });

  it("says a known job site in everyday words, never its software or a code (NS-309, NS-328 slice 4j)", () => {
    expect(
      ["smartrecruiters", "brand_new"].map((ats) =>
        feedLine(ev("handoff.opened", { ats, reason: "captcha" })),
      ),
    ).toEqual([
      "Finish it yourself: the company's job site stopped at a CAPTCHA",
      "Finish it yourself: a form stopped at a CAPTCHA",
    ]);
  });

  it("says Paul closed an application that needed him, in plain words (NS-305)", () => {
    expect(feedLine(ev("handoff.resolved", {}, { actor: "user" }))).toBe(
      "You closed an application that needed you",
    );
  });
});

describe("feedLine: the Apply Gateway (NS-120, NS-160)", () => {
  it("says an application is being submitted and was submitted, never naming the site's software", () => {
    expect([
      feedLine(ev("apply_submission.claimed", { ats: "greenhouse" })),
      feedLine(ev("apply_submission.submitted", { ats: "ashby" })),
    ]).toEqual([
      "Sending an application through the company's job site",
      "Submitted an application through the company's job site",
    ]);
  });

  // NS-432: one line per stop, in the "Finish it yourself" card's own words, no site named.
  it("says why an application stopped, in the card's own words and with no site named", () => {
    expect([
      feedLine(ev("apply_submission.needs_human", { ats: "lever", reason: "captcha" })),
      feedLine(ev("apply_submission.needs_human", { ats: "lever", reason: "outcome_unknown" })),
      feedLine(ev("apply_submission.needs_human", { ats: "lever", reason: "form_changed" })),
      feedLine(ev("apply_submission.needs_human", { ats: "lever", reason: "no_confirmation" })),
      feedLine(ev("apply_submission.needs_human", { ats: "lever", reason: "status_conflict" })),
    ]).toEqual([
      "Finish it yourself: a check that you're a person",
      "Finish it yourself: Northstar could not tell if it was sent",
      "Finish it yourself: the page changed",
      "Finish it yourself: the site gave no clear receipt",
      "An application stopped: the status changed before sending",
    ]);
  });

  it("leaves the handoff's own opening out of the feed, since it repeats the stop (NS-432)", () => {
    expect(FEED_HIDDEN_TYPES).toEqual(["handoff.opened"]);
  });

  it("falls back to plain words for an unknown ATS or reason", () => {
    expect(
      feedLine(ev("apply_submission.needs_human", { ats: "Not A Name", reason: "<b>x</b>" })),
    ).toBe("Finish it yourself: a step only you can finish");
  });

  it("never reads a reason from Object's prototype", () => {
    expect(feedLine(ev("apply_submission.needs_human", { reason: "constructor" }))).toBe(
      "Finish it yourself: a step only you can finish",
    );
  });
});

describe("feedLine: employer accounts and consent (NS-124)", () => {
  it("names the site the way Job site accounts does when one is registered (#794)", () => {
    expect(feedLine(ev("tenant.registered", { tenantKey: "workday:globex", ats: "workday" }))).toBe(
      "Added globex on Workday to your job site accounts",
    );
    expect(
      feedLine(ev("tenant.registered", { tenantKey: "workday:wayne-freight", ats: "workday" })),
    ).toBe("Added wayne freight on Workday to your job site accounts");
  });

  it("says where an account stands now, in the accounts page's words, never a code (#794)", () => {
    const changed = (to: string) =>
      feedLine(
        ev("tenant.account_changed", {
          tenantKey: "workday:globex",
          from: "none",
          to,
          reason: "started",
        }),
      );
    expect(
      ["creating", "verifying", "active", "locked", "needs_human", "none"].map(changed),
    ).toEqual([
      "Your account for globex on Workday: being set up",
      "Your account for globex on Workday: waiting for the email to confirm it",
      "Your account for globex on Workday: ready",
      "Your account for globex on Workday: locked, so sign in yourself to unlock it",
      "Your account for globex on Workday: needs you",
      "Northstar has no account for globex on Workday yet",
    ]);
  });

  it("says Paul's own account is his, never that it needs him (NS-322, #794 review)", () => {
    const mark = (actor: string) =>
      feedLine(
        ev(
          "tenant.account_changed",
          { tenantKey: "workday:globex", from: "none", to: "needs_human" },
          { actor },
        ),
      );
    expect([mark("user"), mark("agent:apply")]).toEqual([
      "You have your own account for globex on Workday, so Northstar won't make one there",
      "Your account for globex on Workday: needs you",
    ]);
  });

  it("says only that an account changed for a status it doesn't know", () => {
    expect(
      feedLine(ev("tenant.account_changed", { tenantKey: "workday:globex", to: "frozen" })),
    ).toBe("Your account for globex on Workday changed");
  });

  it("names a job site it doesn't know, or a missing key, without the code", () => {
    expect([
      feedLine(ev("tenant.registered", { tenantKey: "taleo:acme" })),
      feedLine(ev("tenant.registered", {})),
    ]).toEqual([
      "Added acme on a job site to your job site accounts",
      "Added a job site to your job site accounts",
    ]);
  });

  it("says which notice was accepted and where, never its text", () => {
    expect(feedLine(ev("consent.recorded", { tenantKey: "workday:globex", kind: "privacy" }))).toBe(
      "Accepted the privacy notice for globex on Workday",
    );
    expect(feedLine(ev("consent.recorded", { tenantKey: "workday:globex", kind: "terms" }))).toBe(
      "Accepted the candidate terms for globex on Workday",
    );
  });

  it("says which consent policy Paul chose", () => {
    expect(feedLine(ev("consent.policy_set", { policy: "auto" }, { actor: "user" }))).toBe(
      "You chose to let Northstar accept job sites' terms and privacy notices. Marketing emails are always turned down",
    );
    expect(
      feedLine(ev("consent.policy_set", { policy: "ask_per_tenant" }, { actor: "user" })),
    ).toBe("You set notices to be asked about per employer");
  });
});

describe("feedLine: resilience", () => {
  it("says which dependency paused, after how many failures and why", () => {
    expect(
      feedLine(
        ev("breaker.opened", {
          dependency: "anthropic",
          consecutiveFailures: 5,
          lastError: "RateLimited",
        }),
      ),
    ).toBe(
      "AI help (Claude) stopped working after 5 failed tries (RateLimited). Northstar will try again soon",
    );
  });

  it("says a dependency is being tried again, and that it recovered", () => {
    expect(feedLine(ev("breaker.probing", { dependency: "gmail" }))).toBe(
      "Trying your Gmail again with one test call",
    );
    expect(feedLine(ev("breaker.closed", { dependency: "gmail" }))).toBe(
      "Your Gmail is working again",
    );
  });

  it("agrees with a plural part's name when it recovers (NS-309)", () => {
    const closed = (dependency: string) => feedLine(ev("breaker.closed", { dependency }));
    expect(
      ["source:lever", "ats:greenhouse", "push", "anthropic", "something_new"].map(closed),
    ).toEqual([
      "New jobs from Lever are working again",
      "Greenhouse application pages are working again",
      "Notifications are working again",
      "AI help (Claude) is working again",
      "A part of Northstar is working again",
    ]);
  });

  it("says a part stopped working without a verb to agree with (NS-309)", () => {
    expect(
      feedLine(ev("breaker.opened", { dependency: "source:lever", consecutiveFailures: 1 })),
    ).toBe("New jobs from Lever stopped working after 1 failed try. Northstar will try again soon");
  });

  it("says who switched a subsystem on or off", () => {
    expect(
      feedLine(
        ev("kill_switch.set", { subsystem: "auto_apply", enabled: false }, { actor: "user" }),
      ),
    ).toBe("You switched off sending applications");
    expect(feedLine(ev("kill_switch.set", { subsystem: "source:lever", enabled: true }))).toBe(
      "Northstar switched on new jobs from Lever",
    );
  });

  it("calls an unnamed switch a part of Northstar (NS-305)", () => {
    expect(feedLine(ev("kill_switch.set", { enabled: false }, { actor: "user" }))).toBe(
      "You switched off a part of Northstar",
    );
  });
});

describe("feedLine: sourcing and scoring", () => {
  it("describes a polled board by its counts, never a board or site name (NS-328 slice 4j)", () => {
    expect(
      feedLine(ev("source.polled", { ats: "greenhouse", outcome: "ok", seen: 14, added: 2 })),
    ).toBe("Checked a company's job list: 2 new of 14 jobs");
    expect(feedLine(ev("source.polled", { ats: "lever", outcome: "failed" }))).toBe(
      "Couldn't check a company's job list",
    );
  });

  it("describes watching, quarantine, retry and unwatching a board", () => {
    expect(feedLine(ev("source.watched", { ats: "ashby", tier: 1 }, { actor: "user" }))).toBe(
      "You started watching a company's job list (checked every 10 minutes)",
    );
    expect(
      [2, 3, 7].map((tier) =>
        feedLine(ev("source.watched", { ats: "lever", tier }, { actor: "user" })),
      ),
    ).toEqual([
      "You started watching a company's job list (checked every 20 minutes)",
      "You started watching a company's job list (checked every hour)",
      "You started watching a company's job list",
    ]);
    expect(feedLine(ev("source.quarantined", { ats: "workable", failures: 5 }))).toBe(
      "Now checking a company's job list only once a day or less after 5 tries that didn't work",
    );
    expect(feedLine(ev("source.retried", { ats: "lever" }, { actor: "user" }))).toBe(
      "You started checking a company's job list again",
    );
    // A quarantined board's own probe worked (NS-374 item 33).
    expect(feedLine(ev("source.retried", { ats: "lever" }, { actor: "system" }))).toBe(
      "Northstar started checking a company's job list again",
    );
    expect(feedLine(ev("source.unwatched", { ats: "lever" }, { actor: "user" }))).toBe(
      "You stopped watching a company's job list",
    );
    // NS-484: the line never says where the company was found, whichever way it was.
    const found = "Northstar found a company's job list and started checking it every hour";
    expect(feedLine(ev("source.discovered", { ats: "ashby", tier: 3 }))).toBe(found);
    expect(feedLine(ev("source.discovered", { ats: "lever", tier: 3, via: "crawl" }))).toBe(found);
  });

  it("describes added, merged, completed and scored jobs", () => {
    expect(
      feedLine(ev("job.ingested", { method: "ats_api", ats: "greenhouse", draft: false })),
    ).toBe("Added a job from the company's job site");
    expect(feedLine(ev("job.ingested", { method: "ats_api", ats: "ashby" }))).toBe(
      "Added a job from the company's job site",
    );
    expect(
      ["smartrecruiters", "hn_hiring", "feed", "brand_new"].map((ats) =>
        feedLine(ev("job.ingested", { method: "ats_api", ats })),
      ),
    ).toEqual([
      "Added a job from the company's job site",
      "Added a job from a job list",
      "Added a job from a job list",
      "Added a job from a posting",
    ]);
    expect(feedLine(ev("job.ingested", { method: "text", draft: true }))).toBe(
      "Added a job from a link as a draft: some fields are missing",
    );
    expect(feedLine(ev("job.merged", { sources: 3 }))).toBe(
      "Found the same job again (3 sources now)",
    );
    expect(feedLine(ev("job.draft_completed", { field: "title" }, { actor: "user" }))).toBe(
      "You completed a draft job (title)",
    );
    expect(feedLine(ev("job.scored", { score: 91, band: "queue" }))).toBe(
      "Scored a job 91 (queue)",
    );
  });

  it("describes changed preferences and the re-scoring they caused", () => {
    expect(feedLine(ev("preferences.changed", { toVersion: 4 }, { actor: "user" }))).toBe(
      "You changed your search preferences (version 4)",
    );
    expect(feedLine(ev("preferences.rescored", { version: 4, jobs: 37 }))).toBe(
      "Re-scored 37 jobs for preferences version 4",
    );
  });
});

describe("feedLine: applications and approvals", () => {
  it("words every status move by where it ended up, in the board's words (NS-310)", () => {
    const moved = (to: string) => feedLine(ev(`application.${to}`, { from: "queued", to }));
    expect(APPLICATION_STATUSES.map(moved)).toEqual([
      "Found a job to apply to",
      "Checked how well the job fits you",
      "Getting ready: Northstar will prepare the application",
      "Prepared the application",
      "The application is waiting for your OK",
      "Sending the application",
      "The application needs you to finish it",
      "Sent the application",
      "The company confirmed it got your application",
      "You're interviewing for this job",
      "You got an offer",
      "The application is closed",
      "The application is closed",
      "The application is closed",
    ]);
  });

  it("never shows a status code or the word rejected in a move (NS-310)", () => {
    const lines = APPLICATION_STATUSES.map((to) =>
      feedLine(ev(`application.${to}`, { from: "queued", to })),
    );
    const codes = APPLICATION_STATUSES.flatMap((s) => [s, s.replaceAll("_", " ")]).filter(
      (code) => !["offer", "queued", "submitted", "confirmed"].includes(code),
    );
    expect(lines.filter((l) => codes.some((c) => l.toLowerCase().includes(c)))).toEqual([]);
    expect(lines.filter((l) => /reject/i.test(l))).toEqual([]);
  });

  it("says when an application was sent back, or sent by Paul himself (NS-310)", () => {
    expect(feedLine(ev("application.queued", { from: "awaiting_approval", to: "queued" }))).toBe(
      "Sent back to be prepared again",
    );
    expect(
      feedLine(
        ev(
          "application.submitted",
          { from: "needs_human", to: "submitted", submittedVia: "handoff" },
          { actor: "user" },
        ),
      ),
    ).toBe("You sent the application yourself");
  });

  it("falls back to plain words for a missing or unknown status (NS-310)", () => {
    expect([
      feedLine(ev("application.x", {})),
      feedLine(ev("application.x", { to: "teleported" })),
      feedLine(ev("application.x", { to: "constructor" })),
      feedLine(ev("application.x", { to: "__proto__" })),
    ]).toEqual([
      "The application's status changed",
      "The application's status changed",
      "The application's status changed",
      "The application's status changed",
    ]);
  });

  it("says Paul chose a job to apply to when he queued it himself (NS-293)", () => {
    expect(
      feedLine(ev("application.created", { to: "queued", jobId: "j" }, { actor: "user" })),
    ).toBe("You chose a job to apply to: Northstar will prepare the application");
    expect(feedLine(ev("application.created", { to: "queued", jobId: "j" }))).toBe(
      "Getting ready: Northstar will prepare the application",
    );
  });

  it("says Paul asked for a turned-down application to be prepared again (NS-293)", () => {
    expect(
      feedLine(
        ev(
          "application.queued",
          { from: "awaiting_approval", to: "queued", reasonCode: "prepare_again" },
          { actor: "user" },
        ),
      ),
    ).toBe("You asked Northstar to prepare an application again");
  });

  it("says a round sent back because Paul's details changed will be prepared again (NS-374)", () => {
    expect(
      feedLine(
        ev(
          "application.queued",
          { from: "package_ready", to: "queued", reasonCode: "inputs_changed" },
          { actor: "system" },
        ),
      ),
    ).toBe("Your details changed while Northstar worked: it will prepare the application again");
  });

  it("says an email moved an application, by itself or after Paul confirmed (NS-321)", () => {
    expect(
      feedLine(
        ev("application.rejected", {
          from: "submitted",
          to: "rejected",
          reasonCode: "mail_verified",
          mailKind: "rejection",
        }),
      ),
    ).toBe("The application is closed (from the company's email)");
    expect(
      feedLine(
        ev(
          "application.in_process",
          { from: "submitted", to: "in_process", reasonCode: "mail_confirmed" },
          { actor: "user" },
        ),
      ),
    ).toBe("You're interviewing for this job (you confirmed an email)");
  });

  it("says an email may change an application and where to check it (NS-321)", () => {
    expect(feedLine(ev("mail.status_proposed", { to: "offer", kind: "offer" }))).toBe(
      "An email may mean: you got an offer. Check it in the Inbox",
    );
    expect(feedLine(ev("mail.status_proposal_dismissed", {}, { actor: "user" }))).toBe(
      "You said an email didn't change the application",
    );
  });

  it("says an application left the pipeline because its posting closed (NS-218)", () => {
    expect(
      feedLine(
        ev("application.withdrawn", {
          from: "queued",
          to: "withdrawn",
          reasonCode: "posting_closed",
        }),
      ),
    ).toBe("Application withdrawn: the job's posting closed");
  });

  it("says an application was skipped because the job site asked for a CAPTCHA", () => {
    expect([
      feedLine(
        ev("application.withdrawn", {
          from: "submitting",
          to: "withdrawn",
          reasonCode: "captcha_skipped",
        }),
      ),
      feedLine(
        ev("apply_submission.needs_human", {
          ats: "generic",
          reason: "captcha",
          skipped: true,
        }),
      ),
    ]).toEqual([
      "Application skipped: the job site asked for a CAPTCHA",
      "The job site asked for a CAPTCHA",
    ]);
  });

  it("says Paul removed a job from his queue (NS-405)", () => {
    expect(
      feedLine(
        ev(
          "application.withdrawn",
          { from: "queued", to: "withdrawn", reasonCode: "removed_by_you" },
          { actor: "user" },
        ),
      ),
    ).toBe("You removed a job from your queue");
  });

  it("says Paul put a job back in his queue (NS-417)", () => {
    expect(
      feedLine(
        ev(
          "application.queued",
          { from: "withdrawn", to: "queued", reasonCode: "put_back" },
          { actor: "user" },
        ),
      ),
    ).toBe("You put a job back in your queue");
  });

  it("counts Paul's resume choices for a job, and says when he cleared them (NS-413)", () => {
    const set = (p: Record<string, unknown>) =>
      feedLine(ev("resume.choices_set", p, { actor: "user" }));
    expect([
      set({ keepCount: 1, leaveOutCount: 1, dropCount: 1 }),
      set({ keepCount: 1, leaveOutCount: 0, dropCount: 0 }),
      set({ keepCount: 0, leaveOutCount: 0, dropCount: 0 }),
    ]).toEqual([
      "You chose what goes on a job's resume: 2 lines and 1 skill",
      "You chose what goes on a job's resume: 1 line",
      "You cleared your choices for a job's resume",
    ]);
  });

  it("says Paul starred a job in his queue, and took the star off (NS-405)", () => {
    expect([
      feedLine(ev("queue.kept", { applicationId: "x" }, { actor: "user" })),
      feedLine(ev("queue.unkept", { applicationId: "x" }, { actor: "user" })),
    ]).toEqual([
      "You starred a job in your queue, so Northstar works on it first",
      "You took the star off a job in your queue",
    ]);
  });

  it("describes a withdrawal by Paul or by a gateway (NS-140)", () => {
    expect([
      feedLine(ev("approval.withdrawn", { withdrawnBy: "user" }, { actor: "user" })),
      feedLine(ev("approval.withdrawn", { withdrawnBy: "gateway" })),
    ]).toEqual([
      "You withdrew a request; it can be asked for again",
      "An approval was withdrawn because its content changed; it can be asked for again",
    ]);
  });

  it("says an edit withdrew a request and its edited version is waiting (NS-203)", () => {
    expect(
      feedLine(ev("approval.withdrawn", { withdrawnBy: "user", edited: true }, { actor: "user" })),
    ).toBe("You edited a request; the edited version is waiting for your approval");
  });

  it("says Paul asked to see a password for a reveal, never that it waits or which tenant", () => {
    expect(
      feedLine(
        ev("approval.requested", { kind: "vault_reveal", subject: "vault_reveal:workday-acme" }),
      ),
    ).toBe("You asked to see a saved password");
  });

  it("says a built-in kind rule approved fixed text, never that Paul's own rule did (ADR-0053)", () => {
    const line = (ruleName: string) =>
      feedLine(ev("approval.decided", { decision: "approved", decidedBy: "policy", ruleName }));
    expect([
      line("Prep plans by default"),
      line("Follow-ups by default"),
      line("Recruiter replies by default"),
      line("Prep plans"),
    ]).toEqual([
      "Approved automatically: interview prep time on your Northstar calendar",
      "Approved automatically: a short follow-up for your Gmail drafts",
      "Approved automatically: a set reply to a recruiter for your Gmail drafts",
      "Auto-approved by one of your rules",
    ]);
  });

  it("says an application built only from Paul's details went out with no tap (ADR-0050)", () => {
    expect(
      feedLine(
        ev("approval.decided", {
          decision: "approved",
          decidedBy: "policy",
          ruleName: "Your profile only",
        }),
      ),
    ).toBe("Approved automatically: every answer came from your profile");
  });

  it("describes approval requests, decisions, undo and policies", () => {
    expect(feedLine(ev("approval.requested", { kind: "application_package" }))).toBe(
      "Waiting for your approval: application package",
    );
    expect(
      feedLine(
        ev("approval.decided", { decision: "approved", decidedBy: "user" }, { actor: "user" }),
      ),
    ).toBe("You approved a request");
    expect(feedLine(ev("approval.decided", { decision: "approved", decidedBy: "policy" }))).toBe(
      "Auto-approved by one of your rules",
    );
    expect(feedLine(ev("approval.decided", { decision: "rejected", decidedBy: "user" }))).toBe(
      "You rejected a request",
    );
    expect(feedLine(ev("approval.undone", {}, { actor: "user" }))).toBe(
      "You undid a decision; it is waiting again",
    );
    expect(feedLine(ev("approval.policies_set", { rules: 2, version: 3 }, { actor: "user" }))).toBe(
      "You set 2 auto-approve rules (version 3)",
    );
  });
});

describe("feedLine: profile", () => {
  it("names a LinkedIn export import (NS-133)", () => {
    expect(feedLine(ev("profile.imported", { kind: "linkedin" }))).toBe(
      "Added your LinkedIn export to your profile",
    );
  });

  it("names a personal site import (NS-209)", () => {
    expect(feedLine(ev("profile.imported", { kind: "site" }))).toBe(
      "Added your personal site to your profile",
    );
  });

  it("describes resume import, locked-fact edits and the employment-facts check", () => {
    expect(feedLine(ev("profile.imported"))).toBe("Added your resume to your profile");
    expect(feedLine(ev("profile.locked_fact_edited", { table: "role" }, { actor: "user" }))).toBe(
      "You edited a locked fact (role)",
    );
    expect(feedLine(ev("profile.facts_set", {}, { actor: "user" }))).toBe(
      "You set your official employment record",
    );
    expect(feedLine(ev("profile.facts_checked", { mismatches: 0 }))).toBe(
      "Checked your resume against your employment record: no mismatches",
    );
    expect(feedLine(ev("profile.facts_checked", { mismatches: 1 }))).toBe(
      "Checked your resume against your employment record: 1 mismatch",
    );
  });
});

describe("feedLine: fallbacks and bad payloads", () => {
  it("uses the event's reason for a type without a template", () => {
    expect(feedLine(ev("widget.spun_up", {}, { reason: "Spun up a widget for you" }))).toBe(
      "Spun up a widget for you",
    );
  });

  it("uses the type in words when there is no reason either", () => {
    expect(feedLine(ev("widget.spun_up"))).toBe("Widget spun up");
  });

  it("leaves out payload values of the wrong shape instead of throwing or showing them", () => {
    expect(
      feedLine(
        ev("breaker.opened", {
          dependency: "<script>alert(1)</script>",
          consecutiveFailures: "five",
          lastError: "see https://evil.example",
        }),
      ),
    ).toBe(
      "A part of Northstar stopped working after repeated failures. Northstar will try again soon",
    );
    expect(feedLine(ev("source.polled", { ats: { nested: true }, outcome: "ok" }))).toBe(
      "Checked a company's job list",
    );
  });

  it("never throws, whatever the payload holds", () => {
    for (const type of FEED_TYPES) {
      for (const payload of [{}, { a: null }, { from: 1, to: [], dependency: 7, ats: "" }]) {
        expect(typeof feedLine(ev(type, payload))).toBe("string");
      }
    }
  });

  it("has a template for every event type whose reason alone doesn't say what happened", () => {
    // Other writers give a full sentence in the second person as their reason. A new event
    // type should get a template here; until it does, its reason is shown (NS-311).
    expect([...FEED_TYPES].sort()).toEqual([
      "answer.approved",
      "answer.factual_used",
      "application.*",
      "apply_submission.claimed",
      "apply_submission.needs_human",
      "apply_submission.submitted",
      "approval.decided",
      "approval.policies_set",
      "approval.requested",
      "approval.undone",
      "approval.withdrawn",
      "breaker.closed",
      "breaker.opened",
      "breaker.probing",
      "consent.policy_set",
      "consent.recorded",
      "dead_letter.recorded",
      "growth.checked_in",
      "growth.reviewed",
      "growth.touched",
      "growth.tracks_set",
      "handoff.opened",
      "handoff.resolved",
      "independent_work.set",
      "job.draft_completed",
      "job.ingested",
      "job.merged",
      "job.scored",
      "kill_switch.set",
      "mail.link_queued",
      "mail.linked",
      "mail.status_proposal_dismissed",
      "mail.status_proposed",
      "package.needs_human",
      "preferences.changed",
      "preferences.rescored",
      "profile.facts_checked",
      "profile.facts_set",
      "profile.imported",
      "profile.locked_fact_edited",
      "profile.setting_set",
      "queue.kept",
      "queue.unkept",
      "resume.choices_set",
      "source.discovered",
      "source.polled",
      "source.quarantined",
      "source.retried",
      "source.unwatched",
      "source.watched",
      "story.approved",
      "story.interview_abandoned",
      "tenant.account_changed",
      "tenant.registered",
      "thesis.approved",
      "vault.opened",
      "vault_secret.stored",
      "verification.needs_human",
      "verification.resend",
      "verification.verified",
    ]);
  });
});

describe("feedLine: credential vault", () => {
  it("says a password was saved, and changed on a later version", () => {
    expect(feedLine(ev("vault_secret.stored", { tenant: "workday:acme", version: 1 }))).toBe(
      "Saved the password for acme on Workday",
    );
    expect(feedLine(ev("vault_secret.stored", { tenant: "workday:acme", version: 2 }))).toBe(
      "Changed the password for acme on Workday",
    );
  });

  it("says a saved password was used and what for", () => {
    expect(
      feedLine(ev("vault.opened", { tenant: "workday:acme", version: 1, purpose: "sign_in" })),
    ).toBe("Used the saved password for acme on Workday to sign in");
  });
});

describe("feedLine: mail links", () => {
  it("says an email was linked and by which step", () => {
    expect([
      feedLine(ev("mail.linked", { step: "tag", senderVerified: true })),
      feedLine(ev("mail.linked", { step: "thread", senderVerified: false })),
      feedLine(ev("mail.linked", { step: "sender", senderVerified: true })),
    ]).toEqual([
      "Linked an email to its application by its tagged address",
      "Linked an email to its application by its thread (sender not verified)",
      "Linked an email to its application by its verified sender",
    ]);
  });

  it("says an email waits for Paul to link it, and why", () => {
    expect([
      feedLine(ev("mail.link_queued", { reason: "unknown_tag" })),
      feedLine(ev("mail.link_queued", { reason: "ambiguous" })),
      feedLine(ev("mail.link_queued", { reason: "no_match" })),
    ]).toEqual([
      "An email to an unknown tagged address needs you to link it",
      "An email could belong to more than one application: link it",
      "An email couldn't be linked to an application: link it",
    ]);
  });
});

describe("feedLine: a request closed for a closed posting (NS-239)", () => {
  it("says the system closed it because the job's posting closed", () => {
    expect(
      feedLine(ev("approval.withdrawn", { withdrawnBy: "system", reason: "posting_closed" })),
    ).toBe("An approval request was closed because the job's posting closed");
  });
});

describe("feedLine: lines speak to you (NS-311)", () => {
  // Each type's stored reason, as packages/db writes it today: the template must win over it.
  const LOG_REASONS: [string, Record<string, unknown>, string, string][] = [
    ["growth.tracks_set", {}, "Paul updated his growth tracks", "You updated your growth tracks"],
    ["growth.touched", {}, "Paul worked on a growth track", "You worked on a growth track"],
    [
      "growth.checked_in",
      { minutes: 45 },
      "Paul logged time on a growth track",
      "You logged 45 minutes on a growth track",
    ],
    [
      "growth.reviewed",
      {},
      "Paul reviewed a week of growth time",
      "You reviewed a week of growth time",
    ],
    [
      "independent_work.set",
      {},
      "Paul updated his independent work",
      "You updated your own projects",
    ],
    [
      "story.approved",
      {},
      "Paul approved a story for the story bank",
      "You approved a story for your story bank",
    ],
    [
      "story.interview_abandoned",
      {},
      "Paul skipped this atom",
      "You skipped a resume line in the story interview",
    ],
    [
      "thesis.approved",
      {},
      "Paul approved a positioning thesis",
      "You approved your one-line pitch",
    ],
    [
      "answer.approved",
      {},
      "Paul approved an answer for the answer bank",
      "You approved an answer to reuse on applications",
    ],
    [
      "profile.setting_set",
      { field: "work_authorization" },
      "You updated a profile setting (work_authorization)",
      "You updated your answers for application forms",
    ],
    [
      "answer.factual_used",
      { field: "needs_sponsorship" },
      "A factual question was answered from your needs_sponsorship setting, for your review",
      "Answered an application question from your saved answers, for you to check",
    ],
    [
      "dead_letter.recorded",
      { kind: "apply.submission", reasonCode: "timeout", attempts: 3 },
      "apply.submission stopped after 3 attempts (timeout); it waits for you to retry, skip or hand it off",
      "Northstar stopped after 3 tries at something it couldn't finish. It waits for you under Needs your attention on Status",
    ],
  ];

  it("words each type in the second person, never its stored log reason", () => {
    expect(LOG_REASONS.map(([type, p, reason]) => feedLine(ev(type, p, { reason })))).toEqual(
      LOG_REASONS.map(([, , , line]) => line),
    );
  });

  it("falls back to plain words when a count is missing", () => {
    expect([
      feedLine(ev("growth.checked_in", { minutes: "lots" })),
      feedLine(ev("dead_letter.recorded", { attempts: -1 })),
    ]).toEqual([
      "You logged time on a growth track",
      "Northstar stopped after several tries at something it couldn't finish. It waits for you under Needs your attention on Status",
    ]);
  });

  it("never says Paul, his, profile graph or atom in any templated line", () => {
    const lines = FEED_TYPES.flatMap((type) => [
      feedLine(ev(type, {})),
      feedLine(ev(type, {}, { actor: "user" })),
    ]);
    const withPayloads = LOG_REASONS.map(([type, p, reason]) => feedLine(ev(type, p, { reason })));
    expect(
      [...lines, ...withPayloads].filter((l) => /\bPaul\b|\bhis\b|profile graph|\batom/i.test(l)),
    ).toEqual([]);
  });
});

describe("a refused tailoring in the feed (NS-403)", () => {
  it("names the resume when the package stopped on invalid_resume", () => {
    expect(feedLine(ev("package.needs_human", { reasons: { invalid_resume: 1 } }))).toBe(
      "Check this application for resume",
    );
  });
});

it("keeps a saved application answer distinct from reusable bank approval", () => {
  expect(feedLine(ev("answer.approved", { scope: "application" }))).toBe(
    "You saved an answer for this job",
  );
  expect(feedLine(ev("answer.approved"))).toBe("You approved an answer to reuse on applications");
});

describe("a system closure's own reason (NS-538 slice 4c-3)", () => {
  it("words a stopped follow-up and a cancelled interview as themselves", () => {
    expect([
      feedLine(ev("approval.withdrawn", { withdrawnBy: "system", reason: "company_replied" })),
      feedLine(ev("approval.withdrawn", { withdrawnBy: "system", reason: "interview_cancelled" })),
      feedLine(ev("approval.withdrawn", { withdrawnBy: "system" })),
    ]).toEqual([
      "A follow-up was closed because the company wrote back",
      "A request was closed because the interview was cancelled",
      "An approval request was closed because the job's posting closed",
    ]);
  });
});
