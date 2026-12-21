# ADR-0101 — An ATS-emailed verification code on the submit path (amends ADR-0003 and ADR-0040)

**Status:** Proposed — awaiting Paul's acceptance · **Date:** 2026-12-20

> This record amends ADR-0003 ("Sourcing and automation boundaries") and ADR-0040 item 6 ("A
> stored, read-only Google grant"). It does not replace either; it narrows one clarification into
> ADR-0003 and adds a fourth read-use to ADR-0040. Drafted by an agent at Paul's request; an agent
> never accepts an ADR (ADR-0016 item 6), so this stays Proposed until Paul accepts it himself.

## Context

NS-601 (#1533) sends approved Greenhouse applications hands-off. Some ATS submit flows email an
8-character code after the approved press and require it on the same page before the application is
recorded. Today a human would read that code and type it; NS-601 has the gateway read it from the
applicant's own inbox and enter it, so the send finishes without anyone at the keyboard.

ADR-0040 item 6 already lets the stored read-only grant read such a code during account-creation
steps (its third read-use). ADR-0003 says challenges hand off to the user and (operationally,
NS-446/NS-436) "never retry Submit". This record extends the first and clarifies the second for the
emailed-code case, and leaves everything else in both ADRs unchanged.

## Decision

### Amends ADR-0003 (the "Applying" boundary)

1. **The anti-evasion core is unchanged.** No CAPTCHA/anti-bot solving, no fingerprint spoofing, no
   stealth plugins, no residential/home-IP routing. Any bot or anti-bot challenge (reCAPTCHA,
   hCaptcha, DataDome, a visible puzzle) still hands off to the user and is never automated, solved
   or retried.
2. **An ATS-emailed verification code is not such a challenge.** It confirms the applicant controls
   the inbox the application names. The gateway may read that one code from the applicant's own
   inbox (via ADR-0040 item 6, as amended below), type it on the pressed page's own code step, and
   press the same Submit once more. This is a single continuation of the one approved submission,
   not a retry.
3. **"Never retry Submit" is clarified.** It forbids re-pressing Submit to retry a failed,
   ambiguous or unconfirmed submission (NS-446, NS-436). It does not forbid the one continuation
   press that enters an ATS-demanded emailed code. That press happens **at most once**, only when
   the recorded code-step page is shown, only after the first press's checks pass again, with one
   clean (digits-only) code; the result is judged by the existing strict confirmation marker
   (NS-387, NS-395). Never a third press. On anything unexpected — no code, a malformed code, an
   unrecognised page — it stops and hands off (APPLY-006), never guessing a send.
4. **The code is never logged, stored, or put in a span, event, feed or screenshot** (NS-121,
   VER-005). The mail window is opened before the press and closed if no code is typed.

### Amends ADR-0040 item 6 (a fourth read-use)

Besides (a) the inbox loop, (b) interview detection, and (c) verification-email reads during
account steps, the stored read-only grant may also read **(d) an ATS form's emailed verification
code on the submit path**, under the same discipline as use (c):

- read-only, for one window opened before the press and closed when no code is typed or the wait
  fails or asks for a resend;
- behind the `google_reads` switch and the `google` breaker, each Gmail read also behind the switch
  and the `gmail` breaker;
- the access token swapped inside `packages/gateways` and held in memory for that window only,
  never returned, logged, put in a span, event, error or Temporal history;
- only the applicant's own inbox is read; no link in the mail is ever opened;
- the code stays in the catcher's `VerificationSecret` and is never logged, stored or put in the
  feed (VER-005), and a letters-only or malformed code is never typed (fails safe).

No other item of ADR-0040 changes: the two read scopes, the sealing, Disconnect and the
broken-grant rules are unchanged.

## Consequences

- + One more class of application (Greenhouse boards that email a code) completes hands-off.
- − **This removes a human-in-the-loop checkpoint** that the prior operational model assumed for a
  post-press email check (the signed-in user entering the emailed code within two minutes). It is
  honest automation — reading a code sent to the applicant's own inbox, the same thing ADR-0040
  already does for account creation — not evasion. The compensating controls: the Approval Gate
  before the send, the strict confirmation marker, the self-pausing breaker (trips after one
  unverified send), per-site daily caps, the no-blind-retry rules, and the off-switches (pause
  `google_reads` → no window opens → no code is typed; the per-site send switch; `auto_apply`).
- The CAPTCHA/anti-bot handoff and the no-evasion stance stay exactly as in ADR-0003.

## Alternatives considered

- **Fold the amendment into ADR-0003 and ADR-0040 directly.** That edits accepted ADRs, which an
  agent never does; if Paul prefers that form, the in-place edit is his to make. This separate
  record carries the same decision without an agent touching the accepted files.
- **Keep the human-in-the-loop email check.** Safe, but it leaves Greenhouse-with-a-code
  applications needing a keyboard, which is the gap NS-601 closes. Paul chose the automated read on
  2026-12-20.
