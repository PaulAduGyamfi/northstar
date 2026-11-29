# NS-303: Polish the Settings index, Search alerts and Accounts pages for a first-time user

Status: in progress
Issue: #525 (Parent: #493)
Requirements: UX-020 (plain words), UX-013 (navigation), ACC-001/ACC-008 (accounts and consent),
SRC-015 (fresh-job alerts)
Rules that apply: `.claude/rules/web.md` (plain words, phone width, one message area), ADR-0024 and
NS-246 (the passkey reveal stays exactly as it is), AGENTS.md

## Why
The beta is for a non-technical person: "no jargon … and no clutter" (#493). The pages from #508
and #510 are new and plain. Three older Settings pages still speak like the code: "tier-1
boards", "an IANA name", "Ask me per employer", "employer accounts", "candidate terms", "set here"
and "default". The Settings index is also one flat list.

## Behavior
Words and layout only. Every page reads and saves through the same API endpoints as before, with
no new endpoint, storage, event or behavior.

1. **Settings index (`/settings`).** Two groups, each page with one line on what it is for:
   - **Your details:** Your resume, Your contact details, What jobs you want, Answers for
     application forms.
   - **How Northstar works:** Companies to watch, Fresh-job alerts, Job site accounts.

   The list lives in `src/settings-index.ts`, so a test checks every Settings page is listed once.
2. **Fresh-job alerts (`/settings/search`).**
   - Each setting reads as a sentence: "Quiet hours: 10 PM to 7 AM", "Your time zone:
     Europe/Berlin", "Companies you care most about can still alert you during quiet hours: No".
   - "set here" and "default" become "you chose this" and "Northstar's starting setting".
   - The time-zone box says "like Europe/Berlin or America/New_York". It no longer says "IANA
     name".
   - The tier-1 checkbox reads "Still tell me about jobs at companies I care most about (checked
     every 10 minutes) during quiet hours".
   - "Use the default" becomes "Go back to the starting setting".
   - A save says "Saved." or "Nothing changed."
3. **Job site accounts (`/settings/accounts`, title "Job site accounts").**
   - The intro reads "Job site accounts Northstar made for you", with an empty state saying when
     one appears.
   - Each account's status is in words: "Ready", "Being set up", "Waiting for the email to
     confirm it", "Locked: sign in yourself to unlock it", "Needs you".
   - The choice reads "Agree to a job site's standard terms and privacy notice for me" or "Ask me
     before agreeing to a site's terms". Marketing emails are always declined.
   - "Accepted notices" becomes "Terms you agreed to". Each entry reads "Privacy notice from Acme
     on Workday, agreed 2026-11-20", with "Open it" and "Show the text".
   - No "tenant", "consent", "ATS" or "employer account" on screen.
   - The "Reveal password" button and its flow (`reveal-button.tsx`, `src/reveal.ts`) are not
     touched.
4. **Across all three:** one main action per form, an empty state everywhere a list can be
   empty, and a message area that stays mounted. They also fit at 390 and 320 wide.

## Acceptance criteria
- [ ] `src/settings-index.ts` lists the Settings pages in two groups. A test checks each page
      under `app/settings/*` is listed exactly once and has its own line.
- [ ] `alertRows`, the alert form's labels and `saveWords` use the new words, with tests. No
      "tier", "IANA", "default" or "set here" appears on screen.
- [ ] `ACCOUNT_WORDS`, `POLICY_WORDS`, the notice rows and the page use the new words, with
      tests. A test fails if "tenant", "consent", "ATS" or "employer account" is in their visible
      text.
- [ ] The reveal flow's files are unchanged (`git diff` shows nothing for them).
- [ ] The plain-words, phone-width, nav and states tests pass. The PR has screenshots and an
      old/new wording table.

## Failure modes
Unchanged. A page whose read fails says so in words. When the API is down, the page shows only
the "can't reach Northstar" line.

## Out of scope
Today, the Queue and the app shell (agent 3); Career DNA, Interviews and Health (agent 1). Any
change to the API or the reveal flow.
