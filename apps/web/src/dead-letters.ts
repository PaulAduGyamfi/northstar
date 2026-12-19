import { z } from "zod";
import { JobFit } from "./job-fit";
import { inGuide } from "./setup-guide";

// Stuck work (NS-215, RES-007): the API's open dead letters and the plain words they are shown in,
// including what happens after Paul's retry, skip or hand-off.

export const DeadLettersBody = z.object({
  items: z.array(
    z.object({
      deadLetterId: z.string(),
      kind: z.string(),
      reasonCode: z.string(),
      attempts: z.number(),
      deadAt: z.string(),
      application: z
        .object({
          applicationId: z.string(),
          fit: JobFit,
          jobTitle: z.string().nullable(),
          company: z.string().nullable(),
        })
        .optional(),
    }),
  ),
});
export type DeadLetterItem = z.infer<typeof DeadLettersBody>["items"][number];

export const DEAD_LETTER_ACTIONS = ["retry", "skip", "hand_off"] as const;
export type DeadLetterAction = (typeof DEAD_LETTER_ACTIONS)[number];

// What each button does, in its own words (NS-328): trying again, stopping for good (nothing is
// deleted, but it isn't tried again), or doing it yourself.
export const ACTION_LABELS: Record<DeadLetterAction, string> = {
  retry: "Try again",
  skip: "Stop trying",
  hand_off: "I'll do it myself",
};

type KindWords = { what: string; next: Record<DeadLetterAction, string> };

// Each producer's kind, in words. A kind not listed still shows, as itself.
export const KINDS: Record<string, KindWords> = {
  "apply.stale_sweep": {
    what: "Closing stale application claims",
    next: {
      // The sweep retries on its own every pass (apps/worker sweep.ts): no action starts work.
      retry:
        "Nothing runs now: Northstar tries again every few minutes on its own. If it keeps failing, a new item shows here.",
      skip: "Nothing more is done about this pass. Later passes still run.",
      hand_off:
        "Noted. Northstar still tries this on its own every few minutes, so there is nothing for you to do here. If it keeps happening, tell whoever set Northstar up.",
    },
  },
  // NS-226: a submission run that ended without being sent (apps/worker ending.ts). Since NS-385
  // Try again starts a run that gave up, failed or couldn't start again, once, with the approval
  // Paul gave (the worker's starter, every 10 minutes). A stopped or turned-down one stays stopped.
  "apply.submission": {
    what: "Sending an application",
    next: {
      retry:
        "Northstar tries to send it again within about 10 minutes, if it still has your OK. If Northstar stopped it on purpose, it stays stopped.",
      skip: "Nothing more is done about this run. The application stays where it is in Applications.",
      hand_off:
        "Nothing runs now. Check the application in Applications and your email first: the run may already have sent it, or the job may have closed. Only if it wasn't sent, apply on the job's own page yourself.",
    },
  },
  // NS-213 slice 2: a pass of the relay that tells waiting submissions about Paul's decisions
  // (apps/worker relay.ts). It reads again on every pass, so resolving only records his choice.
  "apply.signal_relay": {
    what: "Passing your approval decisions to waiting submissions",
    next: {
      retry:
        "Nothing runs now: Northstar tries again every minute. If it keeps failing, a new item shows here.",
      skip: "Nothing more is done about this pass. Later passes still run.",
      hand_off:
        "Noted. Northstar still tries this on its own. If it keeps showing up, an approved application may be waiting; check Background work on this page.",
    },
  },
  // NS-240: a detected interview the store refused. Resolving only records Paul's choice; the
  // next calendar check reads the window again on its own.
  "calendar.interview_detection": {
    what: "Finding interviews on your calendar",
    next: {
      retry:
        "Nothing runs now: the next calendar check looks again. An event that changed too many times stays out, and the daily limit clears after a day.",
      skip: "Nothing more is done about this item. Later calendar checks still run.",
      hand_off:
        "Nothing runs now. Check your calendar for the interview yourself: an invite that keeps changing, or many at once, may not be from the company.",
    },
  },
  // NS-241 slice 4: an approved prep plan the Calendar writer couldn't write. Blocks already
  // written stay, and a rerun writes each block once (its event id comes from the approval).
  "calendar.prep_write": {
    what: "Adding approved prep blocks to your Northstar calendar",
    next: {
      retry:
        "Nothing runs now: the next time you add prep blocks, this plan is tried again. Blocks already added aren't added twice.",
      skip: "Nothing more is done about this plan. Blocks already added stay on your Northstar calendar.",
      hand_off:
        "Nothing runs now. Add the prep blocks to your calendar yourself. Any that were already added stay on your Northstar calendar.",
    },
  },
  // NS-238 item 1: an email that stopped `funnel inbox` from reading new mail three times in a
  // run. Later runs pass over it until Paul retries it.
  "mail.poll": {
    what: "Reading new job mail",
    next: {
      retry: "The next inbox check reads this email again.",
      skip: "Later inbox checks pass over this email.",
      hand_off:
        "Later inbox checks pass over this email. Look through your recent job mail in Gmail yourself: one email in it can't be read here.",
    },
  },
  // NS-238 item 1 slice 2: a recruiter email `funnel inbox` couldn't grade.
  "mail.grade": {
    what: "Grading a recruiter email",
    next: {
      retry: "The next inbox check tries to grade this email again.",
      skip: "Later inbox checks leave this email ungraded.",
      hand_off:
        "Later inbox checks leave this email ungraded. It is still in your Inbox here; read it in Gmail from there and decide yourself.",
    },
  },
  // NS-238 item 2's caller: a graded recruiter email `funnel inbox` couldn't file a reply for.
  // Nothing was sent or put in Gmail.
  "mail.reply": {
    what: "Preparing a reply to a recruiter email",
    next: {
      retry: "The next inbox check tries to prepare this reply again.",
      skip: "Later inbox checks prepare no reply to this email.",
      hand_off:
        "Later inbox checks prepare no reply to this email. It is still in your Inbox here; open it in Gmail from there and reply yourself if you want to.",
    },
  },
  // NS-193 slice 3: a notification about a handoff, or (NS-199) a fresh job, or (NS-374 item 23)
  // an application sent or a company's reply, that didn't reach any browser, or whose outcome is
  // unknown. What it was about stays where it was; nothing is pushed again (at most once).
  "push.notify": {
    what: "Sending you a notification",
    next: {
      retry:
        "Nothing is sent again: each item gets at most one notification. An application you need to finish yourself is still on Activity. A new job is still on the jobs page. A company's reply is still in the Inbox.",
      skip: "Nothing more is done about this notification. What it was about is still in Northstar: Activity, your applications, the Inbox or the jobs page.",
      hand_off:
        'Nothing is sent again. Check "Finish it yourself" on Activity and the jobs page yourself; check this page if notifications keep failing.',
    },
  },
  // NS-281 slice 1: an approved reply `funnel drafts` couldn't write as a Gmail draft. Nothing was
  // sent, and a draft already written is never written twice (one per approval).
  "mail.draft_write": {
    what: "Putting an approved reply in your Gmail drafts",
    next: {
      retry:
        "Next time you put approved replies into Gmail, Northstar tries this reply again. A draft already in Gmail isn't added twice.",
      skip: "Northstar won't put this reply in your Gmail drafts. Nothing was sent.",
      hand_off:
        "Northstar won't put this reply in your Gmail drafts. Nothing was sent: write the reply in Gmail yourself if you still want to.",
    },
  },
  // NS-538: an approved note to a person the drafts pass couldn't put in Gmail drafts, or whose
  // earlier try may have made one. Northstar can't look, so Try again is Paul's word that it isn't
  // there: the next run writes it once.
  "mail.outreach_draft": {
    what: "Putting an approved note in your Gmail drafts",
    next: {
      retry:
        "Northstar writes this note into your Gmail drafts again. Press this only if it isn't there already, or you'll get two.",
      skip: "Northstar won't put this note in your Gmail drafts. Nothing was sent.",
      hand_off:
        "Northstar won't put this note in your Gmail drafts. Nothing was sent: write it in Gmail yourself if you still want to.",
    },
  },
  // NS-281 slice 2: an application `funnel inbox` couldn't file a follow-up nudge for. Nothing was
  // sent or put in Gmail.
  "mail.nudge": {
    what: "Preparing a follow-up on an application",
    next: {
      retry: "The next inbox check with follow-ups on tries this follow-up again.",
      skip: "Later inbox checks prepare no follow-up on this email.",
      hand_off:
        "Later inbox checks prepare no follow-up on this email. Follow up from Gmail yourself if you want to; the application is in Applications.",
    },
  },
  // NS-280 slice 2: a queued application whose pipeline run (tailor, form, package, start) stopped
  // part-way. Nothing restarts it from here yet; the application stays where it is.
  "pipeline.job": {
    what: "Preparing an application",
    next: {
      retry:
        "Nothing runs now: Northstar can't start preparing an application again from here yet. It stays where it is in Applications.",
      skip: "Nothing more is done about this run. The application stays where it is in Applications.",
      hand_off:
        "Nothing runs now. Check the application in Applications. If it isn't waiting for your OK, apply on the job's own page yourself.",
    },
  },
  // NS-280 slice 3: a pass of the job pipeline's starter. It reads again on every pass, so
  // resolving only records Paul's choice.
  "pipeline.start": {
    what: "Queueing ready jobs and starting their applications",
    next: {
      retry: "The next pass, within minutes, queues and starts again on its own.",
      skip: "Nothing more is done about this pass. The next pass still runs.",
      hand_off: `Noted. Northstar still tries again on its next round. If it keeps failing, ${inGuide("turningOn")} shows how to turn off preparing applications.`,
    },
  },
  // NS-286: an application Paul approved whose sending never started in time. Northstar never
  // starts it later by itself, so every choice says what Paul can do instead.
  "pipeline.round": {
    what: "Sending an application you approved",
    next: {
      retry:
        "Northstar won't start it by itself now. Apply on the job's own page if you still want it.",
      skip: "Nothing more is done. The application stays as it is.",
      hand_off: "Noted. Northstar leaves it to you. Apply on the job's own page yourself.",
    },
  },
  // NS-294: a pass of the worker's board poll. It reads the boards again on every pass, so
  // resolving only records Paul's choice.
  "jobs.poll": {
    what: "Checking your watched job boards for new jobs",
    next: {
      retry: "The next check, within a minute, looks at your boards again on its own.",
      skip: "Nothing more is done about this check. The next one still runs.",
      hand_off: `Noted. Northstar still checks again on its next round. If it keeps failing, ${inGuide("turningOn")} shows how to turn off checking job boards.`,
    },
  },
  // #794 item 31: a pass of the worker's hourly check of saved job postings. The next hour's pass
  // checks again, so resolving only records Paul's choice.
  "jobs.check": {
    what: "Checking whether saved job postings are still open",
    next: {
      retry: "The next check, within an hour, looks again on its own.",
      skip: "Nothing more is done about this check. The next one still runs.",
      hand_off: "Noted. To pause it for one job site, turn off that site in Pause or resume.",
    },
  },
  // NS-527: a pass of the search for new jobs at more companies, every few hours. The next pass
  // asks again, so resolving only records Paul's choice. Never names where the jobs come from.
  "jobs.provider": {
    what: "Finding new jobs at more companies that match you",
    next: {
      retry: "The next search, in a few hours, looks again on its own.",
      skip: "Nothing more is done about this search. The next one still runs.",
      hand_off: "Noted. Northstar still searches again on its next round.",
    },
  },
  // NS-382: a pass of the worker's daily search of a public web index for companies' job lists.
  // The next day's pass searches again, so resolving only records Paul's choice.
  "jobs.discover": {
    what: "Finding new companies hiring for roles like yours",
    next: {
      retry: "Tomorrow's search looks again on its own.",
      skip: "Nothing more is done about this search. Tomorrow's still runs.",
      hand_off: "Noted. To stop it, turn off finding new companies in What Northstar does for you.",
    },
  },
  // NS-320 slice 3: a pass of the worker's Gmail or Calendar reads with the stored sign-in. It
  // reads again on every pass, so resolving only records Paul's choice.
  "google.read_pass": {
    what: "Reading your Gmail and Calendar on its own",
    next: {
      retry: "The next check, within the hour, reads them again on its own.",
      skip: "Nothing more is done about this check. The next one still runs.",
      hand_off:
        "Noted. Northstar still reads again on its next round. To stop it, disconnect in Settings, Gmail and Calendar.",
    },
  },
  // NS-415 slice 3: a pass of the worker's writes with the stored write grant. It writes again on
  // every pass, and each approved reply or plan once, so resolving only records Paul's choice.
  "google.write_pass": {
    what: "Putting approved drafts and prep time in Gmail and Calendar",
    next: {
      retry: "The next round, within minutes, tries again on its own.",
      skip: "Nothing more is done about this round. The next one still runs.",
      hand_off:
        "Noted. Northstar still tries on its next round. To stop it, disconnect drafts and prep time in Settings.",
    },
  },
  // NS-346: a browser that wouldn't close after an application. It stays until Northstar restarts,
  // so restarting is the fix. Whether it can still reach the internet is the reason's to say: a
  // company's own site's browser is cut off, a Greenhouse one isn't (the wording sweep, 2026-12-10).
  "apply.browser_close": {
    what: "Closing the browser after an application",
    next: {
      retry: "Nothing to try again. Stop Northstar and start it again to clear the stuck browser.",
      skip: "The stuck browser stays until Northstar next restarts.",
      hand_off: "Noted. Stop Northstar and start it again when you can.",
    },
  },
  // NS-522 (ADR-0080): the extension asked again for an application it had already filled. It may
  // have been Paul pressing twice, or someone else using the one-click fill first.
  "extension.fill": {
    what: "Filling an application from the extension",
    next: {
      retry: "Nothing to try again. If it wasn't you, pause one-click filling on this page.",
      skip: "Noted. Nothing more was filled.",
      hand_off: "Noted. Check the application on its job site.",
    },
  },
  // NS-355 slice 2: a pass of the worker's interview prep planning. It plans again every hour, so
  // resolving only records Paul's choice.
  "calendar.prep_plan": {
    what: "Planning prep time for your interviews",
    next: {
      retry: "The next round, within the hour, plans them again on its own.",
      skip: "Nothing more is done about this round. The next one still runs.",
      hand_off:
        "Noted. Northstar still plans again on its next round. You can also plan prep yourself in your own calendar.",
    },
  },
  // NS-281 slice 3c-2: a form question the job pipeline couldn't draft an answer to. Later runs
  // pass over it until Paul retries it.
  "pipeline.answer_draft": {
    what: "Drafting an answer to an application question",
    next: {
      retry:
        "The next time Northstar prepares this application, the next day, it drafts this answer again.",
      skip: "Later runs leave this question for you to answer.",
      hand_off:
        "Later runs leave this question for you. The application waits in Applications; apply on the job's own page yourself, answering it there.",
    },
  },
  // NS-390 slice 3: an application whose cover letter Northstar couldn't draft. Later runs pass
  // over it until Paul retries it.
  "pipeline.cover_letter": {
    what: "Writing a cover letter for an application",
    next: {
      retry:
        "The next time Northstar prepares this application, the next day, it writes the letter again.",
      skip: "Later runs leave the cover letter to you. Add your own in Settings, Your cover letter.",
      hand_off:
        "Later runs leave the cover letter to you. Add your own in Settings, Your cover letter, or apply on the job's own page yourself.",
    },
  },
  // NS-238 item 1: a recorded email `funnel inbox` couldn't read or sort.
  "mail.classify": {
    what: "Sorting a job email",
    next: {
      retry: "The next inbox check tries to sort this email again.",
      skip: "Later inbox checks leave this email unsorted.",
      hand_off:
        "Later inbox checks leave this email unsorted. It is still in your Inbox here; open it in Gmail from there and read it yourself.",
    },
  },
};

const REASONS: Record<string, string> = {
  sweep_failed: "none of the tries worked",
  relay_failed: "none of the tries worked",
  activity_failed: "every attempt to run it failed",
  too_many_changes: "one calendar event changed too many times",
  daily_limit: "too many possible interviews in one day",
  invalid_detection: "the calendar event couldn't be stored as it is",
  unknown_application: "its application wasn't found",
  write_failed: "every try to add them to Google Calendar failed",
  claims_exhausted: "another run kept starting it and stopping part-way",
  plan_not_found: "its stored plan wasn't found",
  plan_changed: "its stored plan changed after you approved it",
  approval_not_valid: "its approval no longer stands",
  rescheduled: "the interview moved and the old approval couldn't be closed",
  draft_failed: "every attempt to write the Gmail draft failed",
  draft_not_found: "its stored reply wasn't found",
  draft_changed: "its stored reply changed after you approved it",
  draft_conflict: "Northstar already made a different draft of this reply",
  // NS-538: a note's earlier write may have made its draft; look in Gmail's Drafts.
  draft_outcome_unknown: "Northstar can't tell if the draft was made, so look in your Gmail drafts",
  read_failed: "Gmail wouldn't give the email",
  step_failed: "linking it to your applications failed",
  classify_failed: "sorting it failed",
  record_refused: "its result couldn't be stored",
  refused: "Claude declined to read it",
  truncated: "Claude's answer was cut off",
  invalid_output: "Claude's answer couldn't be used",
  grade_failed: "grading it failed",
  invalid_headers: "its sender, subject or thread headers can't be replied to safely",
  no_reply_address: "it came from a no-reply address",
  file_refused: "Northstar's approval check refused the reply",
  unknown_grade: "its stored grade isn't one this version knows",
  not_delivered: "no browser took the notification",
  push_paused: "notifications were paused when it was due",
  outcome_unknown: "it can't tell whether the notification went out",
  notify_failed: "none of the tries worked",
  tailor_failed: "every try at fitting your resume to the job failed",
  form_failed: "the job's application form couldn't be read from the company's job site",
  prepare_failed: "every try at preparing the application failed",
  generic_failed: "every try at reading the job site's form failed",
  start_failed: "every attempt to start the submission failed",
  stored_package_missing: "its prepared application wasn't found",
  start_pass_failed: "none of the tries worked",
  round_never_started: "it never started sending in time",
  // Specific submission refusals, waits and approval endings (replacing vague family lines).
  refused_invalid_package: "some details for the form were missing or wrong",
  refused_host_not_allowed: "the job link is not on an allowed site",
  refused_posting_mismatch: "the job link did not match this job",
  refused_file_changed: "your resume or letter changed after you said yes",
  refused_posting_closed: "the job posting closed before it could go out",
  refused_duplicate_requisition: "you already applied for this job",
  gave_up_in_progress: "an earlier try to send it never finished",
  gave_up_ats_busy: "the job site stayed busy with another send too long",
  gave_up_paced: "the wait between sends ran out of time",
  gave_up_daily_cap_reached: "today's daily sending limit stayed full",
  gave_up_undo_window_open: "the undo wait did not end in time",
  not_approved_rejected: "you turned this application down",
  not_approved_undone: "you undid your OK",
  not_approved_withdrawn: "your OK was taken back before sending",
  not_approved_content_changed: "the form details changed after you said yes",
  not_approved_no_package: "the saved application could not be found",
  not_approved_package_mismatch: "the saved application did not match what you approved",
  not_approved_account_step_not_built: "Northstar cannot handle this site's account step yet",
  not_approved_oracle_not_built: "Northstar cannot fill this company's site yet",
  not_approved_policy_not_allowed: "this site needs your own OK, not a rule",
  inbox_pass_failed: "none of the tries at reading your Gmail worked",
  gmail_drafts_pass_failed: "none of the tries at putting approved replies in Gmail worked",
  prep_writes_pass_failed: "none of the tries at adding approved prep time worked",
  write_grant_unreadable: "Northstar couldn't open its saved Google sign-in for drafts",
  write_client_refused: "Google turned down Northstar's sign-in app for drafts",
  write_grant_broken: "Google stopped letting Northstar add drafts and prep time",
  // NS-375: a step of a Gmail read that stopped partway. One a step a day; the next read tries again.
  inbox_poll_stopped: "reading your new job emails stopped partway",
  inbox_classify_stopped: "sorting your job emails stopped partway",
  inbox_status_stopped: "updating applications from your email stopped partway",
  inbox_grade_stopped: "grading recruiter emails stopped partway",
  inbox_reply_stopped: "drafting replies to recruiters stopped partway",
  inbox_alerts_stopped: "reading job alert emails stopped partway",
  inbox_nudge_stopped: "drafting follow-up emails stopped partway",
  // NS-538 slice 4c-3b: closing follow-ups to companies that wrote back stopped partway.
  inbox_outreach_stopped: "closing follow-ups to companies that wrote back stopped partway",
  interviews_pass_failed: "none of the tries at reading your Calendar worked",
  // Robustness pass 2026-12-10 (#794): interview detection stopped partway. One a day.
  interviews_detect_stopped: "finding interviews on your calendar stopped partway",
  // The board poll's and discovery's own pass letters (NS-294, NS-382), which had no words.
  poll_pass_failed: "none of the tries at checking your job boards worked",
  discover_pass_failed: "none of the tries at finding new companies worked",
  check_pass_failed: "none of the tries at checking saved job postings worked",
  // NS-527: the search for new jobs at more companies. Never names where they come from.
  provider_pass_failed: "none of the tries at finding new jobs at more companies worked",
  // #794 audit M2: the hourly check couldn't withdraw some applications whose job closed. One a day.
  withdraw_failed: "taking applications for closed jobs out of your queue failed",
  // NS-374 item 25: a step after scoring that threw. One a step a day; the next check tries again.
  alert_pass_failed: "sending alerts about fresh jobs failed",
  embed_pass_failed: "spotting the same job posted twice failed",
  // NS-374 item 32: reading a draft job's title and company from its posting threw.
  drafts_pass_failed: "reading the title and company of saved drafts failed",
  // #794 item 30's backfill: reading saved jobs' descriptions from their postings threw.
  backfill_pass_failed: "reading saved jobs' descriptions from their postings failed",
  // #794 R8: on several checks in one day, some new postings couldn't be saved or some jobs scored.
  save_pass_failed: "some new job postings couldn't be saved on several checks in one day",
  score_pass_failed: "some saved jobs couldn't be scored on several checks in one day",
  plan_pass_failed: "none of the tries at planning prep time worked",
  left_running: "a browser didn't close, so it is still open but cut off from the internet",
  left_running_open: "a browser didn't close, so it is still open until Northstar restarts",
  grant_unreadable:
    "your saved Google sign-in can't be opened, so connect Gmail and Calendar again in Settings",
  // Robustness pass 2026-12-10, finding 11: Google refused the reads client itself.
  client_refused:
    "Google turned down Northstar's Gmail and Calendar client. Check the reads client in your settings file, then restart Northstar",
  // NS-357: Google refused the read itself, so it was tried once.
  inbox_refused:
    "Google said no to reading your Gmail, so trying again won't help. Check Gmail and Calendar in Settings",
  interviews_refused:
    "Google said no to reading your Calendar, so trying again won't help. Check Gmail and Calendar in Settings",
  no_evidence: "none of your stories or resume lines answer the question",
  provenance: "the draft said something your stories and resume don't",
  voice: "the draft used a phrase you keep deleting",
  follow_ups: "the draft needed more from you first",
  // NS-357: Claude refused the request itself, so drafting it again won't help.
  model_refused: "the AI said no to drafting this answer, so trying again won't help",
  answer_refused: "Northstar's approval check refused the answer",
  file_failed: "the drafted answer couldn't be stored",
  answer_draft_failed: "drafting answers failed or ran out of time",
  // NS-390 slice 3: why a cover letter couldn't be written.
  letter_no_requirements: "the job's posting lists nothing it asks for",
  letter_no_evidence: "none of your stories or resume lines fit what the job asks for",
  letter_refused: "Claude declined to write it",
  letter_truncated: "Claude's letter was cut off",
  letter_invalid_output: "Claude's letter couldn't be used",
  letter_provenance: "the letter said something your stories and resume don't",
  letter_voice: "the letter used a phrase you keep deleting",
  letter_save_failed: "the letter was written but couldn't be saved",
  letter_model_refused: "the AI said no to writing this letter, so trying again won't help",
  // A submission that kept waiting behind a pause switch or the AI spending limit (apps/worker
  // decide.ts HeldBack), before the gave_up_ family below.
  gave_up_held_back: "it stayed paused too long (a pause below, or the AI spending limit)",
  // NS-384: an approved application whose send couldn't start because sending is off. The run
  // ended: nothing sends it later by itself.
  not_started_sending_off: "sending applications was off, so it couldn't start",
  // The robustness pass's wording sweep (2026-12-10): sending was on, but no browser could open
  // the job site (none set up, or it didn't start). Status says what to set up.
  not_started_no_browser:
    "sending was on, but no browser was ready to open the job site. Status says what to set up",
  // NS-522: a second ask for one armed application; nothing was filled the second time.
  arm_reused:
    "the extension asked twice for the same form. If that wasn't you, pause one-click filling",
  // The application wasn't waiting for your OK when its turn came, so nothing was tried.
  needs_human_status_conflict:
    "it wasn't waiting for your OK any more when its turn came, so nothing was sent",
};

// NS-420: each kind's own step forward, beside Try again: the page where Paul can see or fix
// what it was doing. Every kind a producer records has one (dead-letter-fix.test.ts).
export type LetterFix = { label: string; href: string };
export const FIXES: Record<string, LetterFix> = {
  "apply.stale_sweep": { label: "See your applications", href: "/pipeline" },
  "apply.submission": { label: "Check the application", href: "/pipeline" },
  "apply.signal_relay": { label: "See what you approved", href: "/approvals" },
  // A browser left running needs a restart; until then Paul can pause sending here.
  "apply.browser_close": {
    label: "Pause sending until you restart",
    href: "/health#pause-or-resume",
  },
  // A second ask may not have been Paul's: he can pause one-click filling here.
  "extension.fill": {
    label: "Pause one-click filling",
    href: "/health#pause-or-resume",
  },
  "calendar.interview_detection": { label: "Check your interviews", href: "/interviews" },
  "calendar.prep_write": { label: "Check your interviews", href: "/interviews" },
  "calendar.prep_plan": { label: "Check your interviews", href: "/interviews" },
  "mail.poll": { label: "Open the Inbox", href: "/inbox" },
  "mail.classify": { label: "Open the Inbox", href: "/inbox" },
  "mail.grade": { label: "Open the Inbox", href: "/inbox" },
  "mail.reply": { label: "Open the Inbox", href: "/inbox" },
  "mail.nudge": { label: "Open the Inbox", href: "/inbox" },
  "mail.draft_write": { label: "Check Gmail and Calendar", href: "/settings/google" },
  "mail.outreach_draft": { label: "Check Gmail and Calendar", href: "/settings/google" },
  "push.notify": { label: "Check notifications", href: "/" },
  "pipeline.job": { label: "Check the application", href: "/pipeline" },
  "pipeline.start": { label: "Check what Northstar does for you", href: "/settings/features" },
  "pipeline.round": { label: "Check the application", href: "/pipeline" },
  "pipeline.answer_draft": { label: "Check the application", href: "/pipeline" },
  "pipeline.cover_letter": { label: "Add your own cover letter", href: "/settings/cover-letter" },
  "jobs.poll": { label: "Check companies to watch", href: "/settings/companies" },
  "jobs.discover": { label: "Check companies to watch", href: "/settings/companies" },
  "jobs.check": { label: "See your jobs", href: "/jobs" },
  "jobs.provider": { label: "See your jobs", href: "/jobs" },
  "google.read_pass": { label: "Check Gmail and Calendar", href: "/settings/google" },
  "google.write_pass": { label: "Check Gmail and Calendar", href: "/settings/google" },
};

// A kind's own step forward, or null for a kind no producer records yet.
export function letterFix(kind: string): LetterFix | null {
  return Object.hasOwn(FIXES, kind) ? (FIXES[kind] ?? null) : null;
}

// Own keys only: a code such as "constructor" must not find Object's built-ins.
const own = <T>(map: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(map, key) ? map[key] : undefined;

// Every reason code with words, for the readability check on the composed lines (NS-328).
export const REASON_CODES: readonly string[] = Object.keys(REASONS);

export const UNKNOWN_KIND = "Something Northstar was doing";
export const UNKNOWN_REASON = "something went wrong that Northstar can't name yet";

// A submission run's ending (apps/worker ending.ts: `refused_<kind>`, `gave_up_<kind>`,
// `not_approved_<reason>`) or pipeline refusal by its family, NS-302: fallback when a new code
// has no specific sentence in REASONS yet.
function familyReason(code: string): string | undefined {
  if (code.startsWith("refused_")) return "Northstar stopped it before it went out";
  if (code.startsWith("gave_up_")) return "it waited for its turn too many times";
  if (code.startsWith("not_approved_")) return "its approval no longer stands";
  if (code.startsWith("file_refused_")) return "saving the form for your OK was refused";
  if (code.startsWith("move_refused_")) return "moving the application forward was refused";
  return undefined;
}

// The specific application a stuck item belongs to, split into job title, company and link.
export function letterApplication(
  item: DeadLetterItem,
): { jobTitle: string; company: string; href: string } | null {
  const app = item.application;
  if (!app) return null;
  return {
    jobTitle: app.jobTitle ?? "Untitled job",
    company: app.company ?? "Unknown company",
    href: `/pipeline/${encodeURIComponent(app.applicationId)}`,
  };
}

// The specific application a stuck item belongs to, when the API named it.
export function letterTarget(item: DeadLetterItem): { title: string; href: string } | null {
  const app = letterApplication(item);
  if (!app) return null;
  return { title: `${app.jobTitle} at ${app.company}`, href: app.href };
}

// Plain reason text alone (without the "It stopped after N tries:" wrapper), for compact summaries.
export function failureReasonWords(reasonCode: string): string {
  return own(REASONS, reasonCode) ?? familyReason(reasonCode) ?? UNKNOWN_REASON;
}

// One letter as shown: what stopped, why, after how many attempts and when.
export function letterLine(item: DeadLetterItem): { what: string; why: string } {
  // A kind or reason with no words yet reads as a plain fallback, never as its code (NS-292).
  const what = own(KINDS, item.kind)?.what ?? UNKNOWN_KIND;
  const reason = own(REASONS, item.reasonCode) ?? familyReason(item.reasonCode) ?? UNKNOWN_REASON;
  const tries = item.attempts === 1 ? "1 try" : `${item.attempts} tries`;
  // A sentence, not a log line (NS-328): how long it kept trying, then why it stopped.
  return { what, why: `It stopped after ${tries}: ${reason}.` };
}

// What happens next after an action, in words.
export function nextStep(kind: string, action: DeadLetterAction): string {
  const words = own(KINDS, kind)?.next[action];
  if (words) return words;
  return {
    retry: "Sent back to be tried again.",
    skip: "Skipped; it won't be tried again.",
    hand_off: "Handed off for you to do by hand.",
  }[action];
}

// The message for an API refusal code; already resolved counts as done (a resolve is once only).
export function resolveMessage(code: unknown): string {
  if (code === "already_resolved") return "That was already resolved.";
  if (code === "not_found") return "That letter isn't there any more. Reload the page.";
  if (code === "unauthenticated") return "You've been signed out. Sign in again.";
  return "That didn't work. Try again.";
}
