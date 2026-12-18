import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { rowDetail, rowPill, segmentOf } from "./activity-feed";
import { ApplicationHistory, RelatedEmail } from "./application-history";
import { ApplicationProgress } from "./application-progress";
import { ApplicationRow } from "./application-row";
import { liveMarks, liveRows, liveTone, workingCount } from "./applications";
import { secondsLeft, undoTime } from "./approvals";
import { JobGrade } from "./job-grade";
import { pickupClock, pickupLabel } from "./pickup-time";
import { ApplicationsBody, type ApplicationView, preparationStart, watchPickup } from "./pipeline";
import { elapsedTime } from "./progress";

const at = "2026-12-11T15:18:39.000Z";
const queued: ApplicationView = {
  applicationId: "one",
  jobTitle: "Designer",
  company: "Example Studio",
  status: "queued",
  ats: null,
  fitScore: 86,
  fitBand: "queue",
  createdAt: at,
  updatedAt: at,
  pickup: { kind: "estimated", at },
  progress: { step: "tailoring", needs: null },
};

describe("application status and timing", () => {
  it("counts elapsed seconds from the step timestamp, including long runs and clock skew", () => {
    const start = Date.parse(at);
    expect(elapsedTime(start, start - 1000)).toEqual({ seconds: 0, label: "00:00" });
    expect(elapsedTime(start, start + 61999).label).toBe("01:01");
    expect(elapsedTime(start, start + 3600000).label).toBe("01:00:00");
    expect(elapsedTime(start, start + 90065000).label).toBe("25:01:05");
  });

  it("times only active preparation, never a pending pickup or the whole preparation estimate", () => {
    const active = { ...queued, pickup: undefined };
    for (const step of ["tailoring", "filling"]) {
      const progress = { step, needs: null, stepStartedAt: at };
      const app = ApplicationsBody.parse({ items: [{ ...active, progress }] }).items[0];
      if (!app) throw new Error("missing application");
      expect(preparationStart(app)).toBe(Date.parse(at));
      expect(preparationStart({ ...queued, progress })).toBeNull();
      expect(
        preparationStart({ ...active, progress: { ...progress, stepStartedAt: "invalid" } }),
      ).toBeNull();
      expect(
        preparationStart({
          ...active,
          progress: { step, needs: null, estimate: { startedAt: at, usualMinutes: 5 } },
        }),
      ).toBeNull();
      expect(renderToStaticMarkup(<ApplicationRow app={app} now={Date.parse(at)} />)).toContain(
        'role="timer"',
      );
      expect(renderToStaticMarkup(<ApplicationProgress app={app} />)).toContain('role="timer"');
    }
    for (const step of ["sending", "waiting", "needs_you", "not_started", "not_running", "sent"]) {
      expect(
        preparationStart({ ...active, progress: { step, needs: null, stepStartedAt: at } }),
      ).toBeNull();
    }
  });

  it("doesn't label a queued application as active or count it twice", () => {
    const active = { ...queued, applicationId: "two", pickup: undefined };
    expect(workingCount([queued, active])).toBe(1);
    expect(liveTone(queued)).toBe("waiting");
    expect(rowPill(queued).words).toBe("Waiting for pickup");
    const row = renderToStaticMarkup(<ApplicationRow app={queued} />);
    expect(row).toContain("Fit 86");
    expect(row).toContain("Waiting for pickup");
    expect(row).not.toContain("Tailoring");
  });

  it("keeps a person’s approval separate from a wait for pickup", () => {
    const approved: ApplicationView = {
      ...queued,
      status: "awaiting_approval",
      progress: { step: "waiting", needs: null },
      blocker: { stage: "approved_waiting", reasons: ["approved_queued"] },
    };
    expect(segmentOf(approved)).toBe("queue");
    const strip = renderToStaticMarkup(<ApplicationProgress app={approved} />);
    expect(strip).toContain("Approved");
    expect(strip).not.toContain("Waiting for your OK");
    expect(segmentOf({ ...approved, pickup: undefined, blocker: undefined })).toBe("needs");
    expect(
      renderToStaticMarkup(<ApplicationProgress app={{ ...approved, pickup: undefined }} />),
    ).toContain("Next check unavailable");
  });

  it("dates a live review from its request even when an earlier attempt stopped", () => {
    const pendingSince = "2026-12-11T15:25:00.000Z";
    const now = Date.parse(pendingSince) + 1000;
    const app = ApplicationsBody.parse({
      items: [
        {
          ...queued,
          status: "awaiting_approval",
          pickup: undefined,
          progress: { step: "waiting", needs: null },
          blocker: { stage: "needs_approval", reasons: ["new_form"] },
          pendingSince,
          openFailure: {
            deadLetterId: "old",
            attempts: 1,
            kind: "apply",
            reasonCode: "timeout",
            deadAt: at,
          },
        },
      ],
    }).items[0];
    if (!app) throw new Error("missing application");
    expect(rowPill(app).words).toBe("Waiting for your OK");
    expect(rowDetail(app)).toBe("Northstar hasn't sent to this form before.");
    expect(pickupLabel(app, now)).toMatchObject({ label: "Pending since", at: pendingSince });
    const waiting = { ...app, openFailure: undefined, pendingSince: undefined };
    expect(pickupLabel(waiting, now)).toMatchObject({ label: "Pending since", at });
    expect(pickupLabel({ ...waiting, blocker: undefined }, now)).toBeNull();
    expect(
      pickupLabel(
        {
          ...waiting,
          blocker: { stage: "approved_waiting", reasons: ["sending_paused"] },
        },
        now,
      ),
    ).toBeNull();
  });

  it("keeps refreshing after undo and distinguishes a check, a waiting time and a confirmed pickup", () => {
    const start = Date.parse(at);
    const readySince = new Date(start - 75_000).toISOString();
    const app: ApplicationView = {
      ...queued,
      status: "awaiting_approval",
      readySince,
      blocker: { stage: "approved_waiting", reasons: ["approved_queued"] },
    };
    expect(pickupLabel(app, start - 5000)).toMatchObject({ label: "Next check around", at });
    expect(pickupLabel(app, start)).toMatchObject({ label: "Ready since", at: readySince });
    const waiting = { ...app, pickup: undefined };
    expect(watchPickup(waiting)).toBe(true);
    expect(
      watchPickup({
        ...waiting,
        blocker: { stage: "approved_waiting", reasons: ["sending_paused"] },
      }),
    ).toBe(false);
    const sending: ApplicationView = {
      ...queued,
      pickup: undefined,
      status: "submitting",
      pickedUpAt: at,
      progress: { step: "sending", needs: null },
    };
    expect(watchPickup(sending)).toBe(false);
    expect(pickupLabel(sending, start + 1)).toEqual({
      label: "Picked up at",
      at,
      clock: pickupClock(at, start - 1),
    });
    expect(workingCount([sending])).toBe(1);
    expect(rowPill(sending).tone).toBe("sending");
    expect(pickupLabel({ ...sending, pickedUpAt: undefined }, start + 1)).toBeNull();
  });

  it("replaces pickup with the recorded submission or stop time", () => {
    const end = "2026-12-11T15:25:00.000Z";
    const app = { ...queued, pickup: undefined, pickedUpAt: at, updatedAt: end };
    const now = Date.parse(end);
    expect(pickupLabel({ ...app, status: "submitted" }, now)).toMatchObject({
      label: "Submitted at",
      at: end,
    });
    expect(
      pickupLabel({ ...app, status: "confirmed", submittedAt: end, updatedAt: at }, now),
    ).toMatchObject({ label: "Submitted at", at: end });
    expect(pickupLabel({ ...app, status: "needs_human" }, now)).toMatchObject({
      label: "Stopped at",
      at: end,
    });
    expect(
      pickupLabel(
        {
          ...app,
          status: "submitting",
          openFailure: {
            deadLetterId: "one",
            attempts: 1,
            kind: "apply",
            reasonCode: "timeout",
            deadAt: end,
          },
        },
        now,
      ),
    ).toMatchObject({ label: "Stopped at", at: end });
  });

  it("shows one timer in a row or the progress strip, keeping any other reason visible", () => {
    const waiting: ApplicationView = {
      ...queued,
      status: "awaiting_approval",
      pickup: undefined,
      blocker: { stage: "approved_waiting", reasons: ["undo_window_open"], retryAt: at },
    };
    expect(rowDetail(waiting)).toBeNull();
    for (const view of [
      <ApplicationProgress key="progress" app={waiting} />,
      <ApplicationRow key="row" app={waiting} />,
    ]) {
      const html = renderToStaticMarkup(view);
      expect(html.match(/role="timer"/g)).toHaveLength(1);
      expect(html).not.toContain("Next check unavailable");
      expect(html).not.toContain(at);
    }
    const paused: ApplicationView = {
      ...waiting,
      blocker: {
        stage: "approved_waiting",
        reasons: ["undo_window_open", "sending_paused"],
        retryAt: at,
      },
    };
    expect(rowDetail(paused)).toBe("Sending applications is paused.");
  });

  it("counts toward the same deadline after a late open or a hidden tab", () => {
    const end = Date.parse(at);
    expect(
      [120_000, 61_000, 1, 0, -10_000].map((offset) => undoTime(secondsLeft(at, end - offset))),
    ).toEqual(["2:00", "1:01", "0:01", "0:00", "0:00"]);
  });

  it("retains the application if its time is absent or unreadable, and never advances expired checks", () => {
    const list = ApplicationsBody.parse({
      items: [
        {
          ...queued,
          pickup: { at: "bad", kind: "estimated" },
          pickedUpAt: "bad",
          readySince: "bad",
        },
        { ...queued, pickup: undefined },
      ],
    });
    expect(list.items[0]?.pickedUpAt).toBeUndefined();
    expect(list.items[0]?.readySince).toBeUndefined();
    expect(list.items.map((app) => app.pickup)).toEqual([undefined, undefined]);
    const start = Date.parse(at);
    expect(pickupClock(at, start - 1000)).toBe(
      new Date(at).toLocaleString(undefined, {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }),
    );
    expect(pickupClock(at, start)).toBeNull();
    expect(pickupClock("bad", start)).toBeNull();
  });

  it("identifies a manual stop without implying the application is being sent", () => {
    const stopped: ApplicationView = {
      ...queued,
      pickup: undefined,
      status: "needs_human",
      progress: { step: "your_hands", needs: null },
    };
    const html = renderToStaticMarkup(<ApplicationProgress app={stopped} />);
    expect(html).toContain("Finish it yourself");
    expect(html).toContain('aria-hidden="true">Needs you</span>');
    expect(html).not.toContain('aria-hidden="true">Sending</span>');
  });

  it("shows only a valid Gmail thread after a recorded press", () => {
    const show = (relatedThreadId: string, pressed: boolean) => {
      const [app] = ApplicationsBody.parse({
        items: [
          {
            ...queued,
            status: "needs_human",
            stop: { reason: "no_confirmation", pressed, relatedThreadId },
          },
        ],
      }).items;
      if (!app) throw Error("missing application");
      return renderToStaticMarkup(<RelatedEmail app={app} />);
    };
    expect(show("abc123", true)).toContain('href="https://mail.google.com/mail/u/0/#all/abc123"');
    expect(show("abc123", false)).toBe("");
    expect(show("bad/link", true)).toBe("");
  });
  it("limits the orbit without dropping the remaining graded rows", () => {
    const apps = Array.from({ length: 13 }, (_, index) => ({
      ...queued,
      applicationId: String(index),
    }));
    expect(liveMarks(apps)).toHaveLength(10);
    expect(liveRows(apps)).toHaveLength(13);
  });

  it("keeps the real score, its supplied band, and caveats, including at zero", () => {
    const html = renderToStaticMarkup(<JobGrade score={0} band="skip" expanded />);
    expect(html).toContain("Fit 0");
    expect(html).toContain("Weak match");
    expect(renderToStaticMarkup(<JobGrade score={null} />)).toContain("Not scored yet");
    expect(renderToStaticMarkup(<JobGrade score={92} words="Fit 92 · a stretch" />)).toContain(
      "Fit 92 · a stretch",
    );
  });

  it("starts history collapsed and keeps the event sequence and precise times without duplicate claims", () => {
    const items = [
      "application.created",
      "apply_submission.claimed",
      "application.transitioned",
    ].map((type, i) => ({
      type,
      occurredAt: at,
      actor: "system",
      line: ["Added to queue", "Claimed", "Sending the application"][i] ?? "",
    }));
    const history = renderToStaticMarkup(<ApplicationHistory items={items} now={Date.parse(at)} />);
    expect(history).toContain('<details class="application-history"><summary>');
    expect(history).toContain("2 events");
    expect(history).not.toContain("Claimed");
    expect(history).toContain("<ol>");
    expect(history.match(/<time /g)).toHaveLength(2);
    expect(history.indexOf("Added to queue")).toBeLessThan(
      history.indexOf("Sending the application"),
    );
  });
});
