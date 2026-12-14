# NS-437: Know which launch is ready

Issue #1054. Requirements RES-004, RES-013.

Check the local app port before settings or service work. A listener stays untouched and a clear
message tells the user to stop the existing Northstar window or free that port.

Readiness requires announcements from the API, Next app and worker processes spawned by this
launch, plus an HTTP response below 500 from the app. A pre-existing HTTP response alone cannot
report a new launch ready. Early exit and port-bind races stop only this launch's children.

Tests cover port conflict, missing/foreign announcements, all three ready, early bind/worker exits,
and graceful stop followed by restart. No real services, personal data, or secrets in fixtures.
