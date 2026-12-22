// Northstar's service worker (NS-193 slice 2, ADR-0032 item 4). It shows a push's fixed words and
// opens Today, or for a waiting request the Queue with it marked (NS-204), or for a stop or a live
// check the application's own page (NS-602), when Paul taps it.
// Nothing else: no caching, no fetch handling, no action on Paul's behalf. A push carries codes
// and numbers only ({ v, kind, id, application, ats, reason } for a handoff (NS-602), { v, kind, id, age, fit } for a
// fresh job, NS-199, { v, kind, id, request } for a waiting request, NS-204, { v, kind, more } for
// more waiting requests than a pass pushes one by one, NS-204 slice 2, { v, kind, id } for an
// application sent and { v, kind, id, about } for a company's reply, NS-374); the words below are
// a copy of pushWords in packages/domain (push-payload.ts), and a test there checks they agree.

const ATS_FORM = {
  greenhouse: "The company's job site",
  lever: "The company's job site",
  ashby: "The company's job site",
  smartrecruiters: "The company's job site",
  generic: "A form",
};
// Where a handoff stopped, in the feed line's words (NS-432): HANDOFF_STOP_WORDS in feed.ts.
const STOP = {
  unmapped_required: "Questions Northstar has no answer for",
  mfa: "A code or link sent to your email",
  login: "A sign-in",
  account: "A sign-in or a new account",
  captcha: "A check that you're a person",
  form_changed: "The page changed",
  driver_error: "Northstar couldn't read the page",
  no_confirmation: "The site gave no clear receipt",
  outcome_unknown: "Northstar could not tell if it was sent",
};
// The stops where the form may already have gone out: PUSH_MAY_HAVE_GONE in push-payload.ts.
const MAY_HAVE_GONE = ["no_confirmation", "driver_error", "outcome_unknown"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A request waiting in the Queue (NS-204): REQUEST_WORDS in push-payload.ts.
const REQUEST = {
  application_package: "An application",
  answer: "An answer for your bank",
  email_reply: "An email reply",
  outreach: "An outreach message",
  profile_fix: "A profile fix",
  growth_plan: "A growth plan",
  prep_plan: "An interview prep plan",
};

// A handoff push with valid ids and known codes, else false (NS-193; its application, NS-602).
function isHandoff(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "handoff" &&
    Object.keys(data).length === 6 &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    typeof data.application === "string" &&
    UUID.test(data.application) &&
    typeof data.ats === "string" &&
    Object.hasOwn(ATS_FORM, data.ats) &&
    typeof data.reason === "string" &&
    Object.hasOwn(STOP, data.reason)
  );
}

// An approval push with a valid id and a known kind, else false (NS-204).
function isApproval(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "approval" &&
    Object.keys(data).length === 4 &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    typeof data.request === "string" &&
    Object.hasOwn(REQUEST, data.request)
  );
}

// The overflow push's bound (MAX_WAITING_MORE in push-payload.ts).
const MAX_WAITING_MORE = 200;

// An overflow push (NS-204 slice 2): a whole count in range and nothing else, else false.
function isApplicationWaiting(data) {
  return (
    data?.v === 1 &&
    data.kind === "application_waiting" &&
    Object.keys(data).length === 3 &&
    Number.isInteger(data.count) &&
    data.count >= 2 &&
    data.count <= MAX_WAITING_MORE
  );
}
function isSummary(data) {
  return (
    data?.v === 1 &&
    data.kind === "application_summary" &&
    Object.keys(data).length === 4 &&
    [data.sent, data.confirmed].every((n) => Number.isInteger(n) && n >= 0 && n <= 1000)
  );
}
function isWaiting(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "approvals_waiting" &&
    Object.keys(data).length === 3 &&
    Number.isInteger(data.more) &&
    data.more >= 1 &&
    data.more <= MAX_WAITING_MORE
  );
}

// The day's quick-items push (NS-353): a whole count in range and nothing else, else false.
function isQuickItems(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "quick_items" &&
    Object.keys(data).length === 3 &&
    Number.isInteger(data.count) &&
    data.count >= 1 &&
    data.count <= MAX_WAITING_MORE
  );
}

// The most items one "needs your attention" push counts (MAX_ATTENTION_PER_PUSH in push-payload.ts).
const MAX_ATTENTION_PER_PUSH = 50;

// "Needs your attention" (NS-374 item 23): a whole count in range and nothing else, else false.
function isAttention(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "attention" &&
    Object.keys(data).length === 3 &&
    Number.isInteger(data.count) &&
    data.count >= 1 &&
    data.count <= MAX_ATTENTION_PER_PUSH
  );
}

// An application Northstar sent (NS-374 item 23): a valid id and nothing else, else false.
function isApplied(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "applied" &&
    Object.keys(data).length === 3 &&
    typeof data.id === "string" &&
    UUID.test(data.id)
  );
}

// A company confirmed an application (#794, ConfirmedPush in push-payload.ts): a valid id and a
// true or false `checked`, nothing else, else false.
function isConfirmed(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "confirmed" &&
    Object.keys(data).length === 4 &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    typeof data.checked === "boolean"
  );
}

// Which check waits now (LIVE_CHECK_WORDS in push-payload.ts, NS-602).
const LIVE_CHECK = {
  captcha: "A job site wants to see that you're a person.",
  email_code: "A job site emailed you a code to type in.",
};

// A check waiting now (NS-602): a valid id and a known check, nothing else, else false.
function isLiveCheck(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "live_check" &&
    Object.keys(data).length === 4 &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    typeof data.check === "string" &&
    Object.hasOwn(LIVE_CHECK, data.check)
  );
}

// What a company's answer was about (REPLY_WORDS in push-payload.ts). Never "rejected".
const REPLY = {
  interview: "A company wants to talk about an interview.",
  assessment: "A company sent you an assessment.",
  offer: "A company wrote about an offer.",
  other: "A company replied about one of your applications.",
};

// A company wrote back (NS-374 item 23): a valid id and a known code, else false.
function isReply(data) {
  return (
    data &&
    data.v === 1 &&
    data.kind === "reply" &&
    Object.keys(data).length === 4 &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    typeof data.about === "string" &&
    Object.hasOwn(REPLY, data.about)
  );
}

// Where a tap opens: the Queue with that request marked, built from the checked id only, never a
// URL from the push; the overflow push opens the Queue; an application sent opens its own page and
// a reply the Inbox, "needs your attention" Status; every other push opens Today (pushPath in push-payload.ts). A push never
// approves: Paul approves in the Queue himself, signed in.
function path(data) {
  if (isApproval(data)) return `/approvals?request=${data.id}`;
  // A stop for Paul opens its application's page, from the checked id only (NS-602).
  if (isHandoff(data)) return `/pipeline/${data.application}`;
  if (isApplied(data)) return `/pipeline/${data.id}`;
  if (isLiveCheck(data)) return `/pipeline/${data.id}`;
  if (isReply(data)) return "/inbox";
  if (isConfirmed(data)) return data.checked ? `/pipeline/${data.id}` : "/inbox";
  if (isAttention(data)) return "/health";
  return isApplicationWaiting(data) || isWaiting(data) || isQuickItems(data) ? "/approvals" : "/";
}

// An application's notification has "Approve" and "See it" (NS-325, ADR-0041; pushActions in
// push-payload.ts). Only for a valid approval push of an application package, so a reply, answer
// or prep plan never gets the button.
function actions(data) {
  if (!isApproval(data) || data.request !== "application_package") return [];
  return [
    { action: "approve", title: "Approve" },
    { action: "see", title: "See it" },
  ];
}

// Where "Approve" opens: the approve page for that one request, from the checked id only
// (pushApprovePath). The page never acts on load: Paul presses a button naming the job there.
function approvePath(data) {
  return actions(data).length > 0 ? `/approvals/approve?request=${data.id}` : null;
}

// A fresh-job push's bounds (MAX_FRESH_AGE_MINUTES and the 0-100 fit score in push-payload.ts).
const MAX_FRESH_AGE_MINUTES = 24 * 60;

// A whole number from min to max, never a string or a fraction.
const wholeIn = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

// "12 min ago", as ageText in push-payload.ts.
function ageText(minutes) {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h ago`;
  return `${Math.floor(m / (24 * 60))} days ago`;
}

// The words for a push, from known codes only. Anything else shows the generic line: the browser
// requires a notification for every push, and no text from a push is ever shown as it came.
function words(data) {
  if (isSummary(data))
    return {
      title: "Application update",
      body: `Today: ${data.sent} sent, ${data.confirmed} confirmed`,
      tag: "application_summary",
    };
  if (isApplicationWaiting(data))
    return {
      title: "Waiting for your approval",
      body: `${data.count} applications are waiting.`,
      tag: "application_waiting",
    };

  if (isHandoff(data)) {
    const next = MAY_HAVE_GONE.includes(data.reason)
      ? "Open Northstar and check before you send it again."
      : "Open Northstar to finish it.";
    return {
      title: "Finish it yourself",
      body: `${STOP[data.reason]}. ${next}`,
      tag: `handoff:${data.id}`,
    };
  }
  if (isApproval(data)) {
    return {
      title: "Waiting for your approval",
      body: `${REQUEST[data.request]} is waiting for you. Open it to review and approve.`,
      tag: `approval:${data.id}`,
    };
  }
  if (isWaiting(data)) {
    const n = data.more;
    return {
      title: "Waiting for your approval",
      body: `${n} more ${n === 1 ? "request is" : "requests are"} waiting in the Queue. Open it to review them.`,
      tag: "approvals_waiting",
    };
  }
  if (isQuickItems(data)) {
    const n = data.count;
    return {
      title: "Quick items to approve",
      body: `${n} quick ${n === 1 ? "item is" : "items are"} waiting. Open Review.`,
      tag: "quick_items",
    };
  }
  if (isAttention(data)) {
    const n = data.count;
    return {
      title: "Needs your attention",
      body: `${n} ${n === 1 ? "thing needs" : "things need"} you in Northstar. Open it to see them.`,
      tag: "attention",
    };
  }
  if (isApplied(data)) {
    return {
      title: "Application sent",
      body: "Northstar sent one of your applications. Open it to see what was sent.",
      tag: `applied:${data.id}`,
    };
  }
  if (isLiveCheck(data)) {
    return {
      title: "Finish a check now",
      body: `${LIVE_CHECK[data.check]} You have 2 minutes. Open Northstar now.`,
      tag: `live_check:${data.id}`,
    };
  }
  if (isReply(data)) {
    return {
      title: "A company wrote back",
      body: `${REPLY[data.about]} Open the Inbox to read it.`,
      tag: `reply:${data.id}`,
    };
  }
  if (isConfirmed(data)) {
    return data.checked
      ? {
          title: "Application confirmed",
          body: "A company wrote to say it got your application. Open it to see where it stands.",
          tag: `confirmed:${data.id}`,
        }
      : {
          title: "An email may confirm an application",
          body: "Check it in the Inbox to say whether it does.",
          tag: `confirmed:${data.id}`,
        };
  }
  if (
    data &&
    data.v === 1 &&
    data.kind === "fresh_job" &&
    typeof data.id === "string" &&
    UUID.test(data.id) &&
    wholeIn(data.age, 0, MAX_FRESH_AGE_MINUTES) &&
    wholeIn(data.fit, 0, 100)
  ) {
    return {
      title: "A fresh job fits you",
      body: `Posted ${ageText(data.age)} · Fit ${data.fit}. Open Northstar to see it.`,
      tag: `fresh_job:${data.id}`,
    };
  }
  return { title: "Northstar", body: "Something needs you. Open Northstar.", tag: "northstar" };
}

self.addEventListener("push", (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  const w = words(data);
  // The path rides on the notification itself, computed here from the checked payload.
  event.waitUntil(
    self.registration.showNotification(w.title, {
      body: w.body,
      tag: w.tag,
      actions: actions(data),
      data: { path: path(data), approvePath: approvePath(data) },
    }),
  );
});

// Tapping opens this app's own page for the push on its own origin (Today, the Queue, the Queue
// with the request marked, an application's approve page, an application's own page, the Inbox or
// Status), never a URL from the push. Only the paths `path` and `approvePath` build are taken; the
// approve page and an application's page always name their id.
const UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OPENABLE = new RegExp(
  `^/(?:approvals(?:\\?request=${UUID_RE})?|approvals/approve\\?request=${UUID_RE}|pipeline/${UUID_RE}|inbox|health)?$`,
);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only the "Approve" button reaches the approve page; a plain tap or "See it" opens the card.
  const data = event.notification.data;
  const wanted = event.action === "approve" && data?.approvePath ? data.approvePath : data?.path;
  const target = typeof wanted === "string" && OPENABLE.test(wanted) ? wanted : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          // navigate() refuses a tab this worker doesn't control yet: then just focus it.
          return w
            .navigate(target)
            .then((c) => (c ? c.focus() : w.focus()))
            .catch(() => w.focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
