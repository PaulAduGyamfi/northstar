# NS-529: Wait for a site's script to send the form

Parent: #794. Requirements: APPLY-002, APPLY-006, RES-006.

## Problem

Lever doesn't send its form when the button is pressed. Its script first runs an invisible hCaptcha
check, then sends the form. After the press the driver waited for the network to go quiet, but the
page was already quiet, so that wait returned at once. The driver read the page before the form had
gone out, found no receipt, and the run ended. Ending the run refuses any later request, so a late
send never goes out, and the application shows "The site gave no clear receipt. It may have gone
out." This can happen to every application on a hosted form whose own script sends it.

The cause was read from the code and reproduced in a local Chromium. It was not seen on the live
site, so whether an application that already stopped this way went out is unknown.

## Change

On the hosted form sites, after the press, the driver watches the page until one of these happens:

- the page moves on from the form's address. When the guard refuses the page's own form POST (a
  changed destination, for example), the browser moves to its error page, so that ends it too;
- the site shows a check for a person, which ends as that check, as before;
- the step's time is spent (60 seconds).

It only watches. It never presses again, and every later check is unchanged: the form's one POST,
this posting's receipt page, the form gone, the receipt words. The span says whether the guard let
the form's POST out (`northstar.apply.form_posted`). True isn't proof that the site took it, and
neither value is a reason to apply again without a person's check.

## Limits

- A form the site refuses and shows again at the same address is now reported after the full wait.
- A form sent by the script's own request (fetch) is refused as before, but only reported after the
  full wait.
- A refused send that leaves the browser's error page ends as `driver_error`, not `no_confirmation`.
  Both tell the person to check first, and neither is tried again.
- A page that changes its address before it sends, a send in the wait's last moments, and a check
  that shows only briefly can still end with no receipt. Each is a handoff, never a second send.
- Lever's EU host isn't helped: its invisible check isn't allowed through there (NS-480).
- The card still says the application may have gone out, even when no POST did. Saying it didn't
  needs its own ticket, since a wrong answer there could send an application twice.
- Applications that already stopped this way aren't changed. A person checks them.

## Tests

In a real Chromium, with Lever's recorded shape: a script that sends the form three seconds after
the press ends as a receipt, with one POST; a check shown after the press ends as that check, with
none. A frame's refused form before the send doesn't end the watch. A send to another posting is
refused and ends well before the step's time. The span's value is checked in each case.
