import { describe, expect, it } from "vitest";
import {
  atStep,
  errorName,
  type FillOnlyRunPorts,
  notPressed,
  questionsCause,
  readStop,
  renderTable,
  runFillOnly,
  StepFailed,
  siteKind,
  stopCause,
} from "./fill-only.js";

// The fill-only command's own steps (NS-459) on fakes: the safety interlock around the built-in
// "Your profile only" rule, one job's failure never stopping the rest, and a table of codes only.
// The gateway's tests prove the press is never made (packages/gateways, fill-only*.test.ts).

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function fakes(over: Partial<FillOnlyRunPorts> = {}) {
  const calls: string[] = [];
  const ports: FillOnlyRunPorts = {
    savedApplicationRule: async () => false,
    profileSendOn: async () => true,
    setProfileSend: async (on) => {
      calls.push(`profile:${on ? "on" : "off"}`);
      return true;
    },
    job: async (url) => {
      calls.push(`job:${url}`);
      return { ok: true, applicationId: "app-1", created: true };
    },
    prepare: async () => ({ ok: true }),
    fill: async () => {
      calls.push("fill");
      return { kind: "filled", steps: "open:done fill:done submit:done", png: PNG };
    },
    keepScreenshot: async (n) => `private/fill-only/run/${n}.png`,
    release: async (id) => {
      calls.push(`release:${id}`);
      return true;
    },
    ...over,
  };
  return { ports, calls };
}

describe("runFillOnly (NS-459)", () => {
  it("refuses to run, touching nothing, while Paul has a saved application rule", async () => {
    const { ports, calls } = fakes({ savedApplicationRule: async () => true });
    expect([await runFillOnly(["https://example.com/a"], ports), calls]).toEqual([
      { kind: "refused", reason: "saved_application_rule" },
      [],
    ]);
  });

  it("pauses the profile rule before the first job and resumes it after the last", async () => {
    const { ports, calls } = fakes();
    await runFillOnly(["https://example.com/a"], ports);
    expect(calls).toEqual([
      "profile:off",
      "job:https://example.com/a",
      "fill",
      "release:app-1",
      "profile:on",
    ]);
  });

  it("resumes the profile rule even when a job's step throws", async () => {
    const { ports, calls } = fakes({
      keepScreenshot: async () => {
        throw new Error("disk full");
      },
    });
    const run = await runFillOnly(["https://example.com/a"], ports);
    expect([run.kind === "done" && run.rows[0]?.reasons, calls.at(-1)]).toEqual([
      ["threw"],
      "profile:on",
    ]);
  });

  it("leaves a rule Paul had already paused paused", async () => {
    const { ports, calls } = fakes({ profileSendOn: async () => false });
    await runFillOnly(["https://example.com/a"], ports);
    expect(calls.filter((c) => c.startsWith("profile:"))).toEqual([]);
  });

  it("goes on to the next job after one throws, naming the error's class only", async () => {
    const { ports } = fakes({
      job: async (url) => {
        if (url.endsWith("a")) throw new TypeError("secret detail");
        return { ok: true, applicationId: "app-2", created: true };
      },
    });
    const run = await runFillOnly(["https://example.com/a", "https://example.com/b"], ports);
    expect(run.kind === "done" && run.rows.map((r) => [r.stage, r.reasons, r.cause])).toEqual([
      ["save", ["threw"], "TypeError"],
      ["filled", [], null],
    ]);
  });

  it("names the sub-step a preparation threw in, with the browser call but no message", async () => {
    const { ports } = fakes({
      prepare: () =>
        atStep("read", async () => {
          const timeout = new Error("page.goto: Timeout 30000ms exceeded at https://example.com/x");
          timeout.name = "TimeoutError";
          throw timeout;
        }),
    });
    const run = await runFillOnly(["https://example.com/a"], ports);
    expect(run.kind === "done" && run.rows.map((r) => [r.stage, r.reasons, r.cause])).toEqual([
      ["prepare", ["threw:read"], "TimeoutError:page.goto"],
    ]);
  });

  it("names only the class when a message doesn't start with a plain call name", () => {
    expect(errorName(new StepFailed("tailor", new RangeError("value 42 at /home/x: bad")))).toBe(
      "RangeError",
    );
  });

  it("records where each job stopped: saving, preparing or filling", async () => {
    const { ports } = fakes({
      job: async (url) =>
        url.endsWith("a")
          ? { ok: false, stage: "save", reasons: ["not_a_job"] }
          : { ok: true, applicationId: url, created: true },
      prepare: async (id) =>
        id.endsWith("b") ? { ok: false, reasons: ["no_ats_source"] } : { ok: true },
      fill: async () => ({
        kind: "stopped",
        reasons: ["form_changed"],
        steps: "open:done fill:failed",
        cause: "combobox",
        png: null,
      }),
    });
    const run = await runFillOnly(
      ["https://example.com/a", "https://example.com/b", "https://example.com/c"],
      ports,
    );
    expect(run.kind === "done" && run.rows.map((r) => [r.stage, r.reasons, r.cause])).toEqual([
      ["save", ["not_a_job"], null],
      ["prepare", ["no_ats_source"], null],
      ["fill", ["form_changed"], "combobox"],
    ]);
  });
});

describe("a preparation stop's cause (NS-461)", () => {
  it("takes the read's reason as the cause only for a stop at not_a_form", () => {
    const why = { why: "other_posting" as const };
    expect([
      readStop({ kind: "needs_human", reasons: { not_a_form: 1 } }, why),
      readStop({ kind: "needs_human", reasons: { page_challenge: 1 } }, why),
      readStop({ kind: "needs_human", reasons: { not_a_form: 1 } }, {}),
      readStop({ kind: "filed" }, why),
    ]).toEqual([{ ok: false, reasons: ["not_a_form"], cause: "other_posting" }, null, null, null]);
  });

  it("prints why the page read was not a form as the stop's cause", async () => {
    const { ports } = fakes({
      prepare: async () => ({ ok: false, reasons: ["not_a_form"], cause: "no_application" }),
    });
    const run = await runFillOnly(["https://example.com/a"], ports);
    expect(run.kind === "done" && run.rows.map((r) => [r.stage, r.reasons, r.cause])).toEqual([
      ["prepare", ["not_a_form"], "no_application"],
    ]);
  });
});

describe("a stop for Paul's answers (NS-463)", () => {
  it("names the saved answers by key and counts the questions left to type", () => {
    expect([
      questionsCause(["linkedin_url", "work_authorization"], 3),
      questionsCause(["linkedin_url"], 0),
      questionsCause([], 2),
      questionsCause([], 0),
    ]).toEqual([
      "missing:linkedin_url,work_authorization; type:3",
      "missing:linkedin_url",
      "type:2",
      null,
    ]);
  });

  it("counts the required fields the page can't offer by their reason code (NS-487)", () => {
    expect([
      questionsCause([], 0, ["no_option", "kind_mismatch", "no_option"]),
      questionsCause(["work_authorization"], 1, ["no_label"]),
    ]).toEqual([
      "unavailable:no_option=2,kind_mismatch=1",
      "missing:work_authorization; type:1; unavailable:no_label=1",
    ]);
  });

  it("prints a reason that isn't a plain code as other, never its text (NS-487)", () => {
    expect(questionsCause([], 0, ["What is your visa status?", "no_value"])).toBe(
      "unavailable:other=1,no_value=1",
    );
  });

  it("reads the page's unavailable fields into the cause (NS-487)", async () => {
    const cause = await stopCause(async () => [
      [],
      [{ unavailableReason: "no_option" }, { unavailableReason: undefined }],
    ]);
    expect(cause).toBe("type:1; unavailable:no_option=1");
  });

  it("says read_failed when the page's reads fail, never a blank cause (NS-487)", async () => {
    const cause = await stopCause(async () => {
      throw new TypeError("Ana Example's answer was unreadable");
    });
    expect(cause).toBe("read_failed:TypeError");
  });
});

describe("nothing a run queues is left for a rule to send (NS-459 security review)", () => {
  it("takes an application it created out of the queue when preparing stops", async () => {
    const { ports, calls } = fakes({ prepare: async () => ({ ok: false, reasons: ["no_phone"] }) });
    await runFillOnly(["https://example.com/a"], ports);
    expect(calls).toEqual([
      "profile:off",
      "job:https://example.com/a",
      "release:app-1",
      "profile:on",
    ]);
  });

  it("takes it out of the queue after a step throws", async () => {
    const { ports, calls } = fakes({
      prepare: async () => {
        throw new Error("boom");
      },
    });
    await runFillOnly(["https://example.com/a"], ports);
    expect(calls.slice(-2)).toEqual(["release:app-1", "profile:on"]);
  });

  it("keeps the profile rule paused when an application couldn't leave the queue", async () => {
    const { ports, calls } = fakes({ release: async () => false });
    const run = await runFillOnly(["https://example.com/a"], ports);
    expect([
      run.kind === "done" && run.restored,
      run.kind === "done" && run.rows[0]?.reasons,
      calls.includes("profile:on"),
    ]).toEqual([false, ["left_in_queue"], false]);
  });

  it("leaves an application the job already had in the queue, as it was", async () => {
    const { ports, calls } = fakes({
      job: async () => ({ ok: true, applicationId: "older", created: false }),
    });
    await runFillOnly(["https://example.com/a"], ports);
    expect(calls.some((c) => c.startsWith("release:"))).toBe(false);
  });

  it("says when the rule was already paused, and doesn't resume it", async () => {
    const { ports } = fakes({ profileSendOn: async () => false });
    const run = await runFillOnly(["https://example.com/a"], ports);
    expect(run.kind === "done" && [run.pausedBefore, run.restored]).toEqual([true, false]);
  });
});

describe("the fill-only table", () => {
  it("shows a filled run's last submit step as not pressed", () => {
    expect(
      notPressed([
        { step: "open", outcome: "done" },
        { step: "fill", outcome: "done" },
        { step: "submit", outcome: "done" },
      ]),
    ).toEqual([
      { step: "open", outcome: "done" },
      { step: "fill", outcome: "done" },
      { step: "submit", outcome: "not_pressed" },
    ]);
  });

  it("names each site type by its host", () => {
    expect(
      [
        "https://boards.greenhouse.io/x/jobs/1",
        "https://job-boards.greenhouse.io/x/jobs/1",
        "https://jobs.ashbyhq.com/x/1",
        "https://jobs.lever.co/x/1",
        "https://jobs.smartrecruiters.com/X/1",
        "https://x.wd5.myworkdayjobs.com/S/job/1",
        "https://apply.workable.com/x/j/1",
        "https://x.fa.us2.oraclecloud.com/hcmUI/1",
        "https://www.google.com/about/careers/applications/jobs/results/1",
        "https://careers.example.com/job/1",
        "not a link",
      ].map(siteKind),
    ).toEqual([
      "greenhouse",
      "greenhouse_current",
      "ashby",
      "lever",
      "smartrecruiters",
      "workday",
      "workable",
      "oracle",
      "google",
      "career_site",
      "bad_link",
    ]);
  });

  it("prints codes, steps and the screenshot's path, never a link or a value", () => {
    const table = renderTable([
      {
        n: 1,
        site: "ashby",
        stage: "filled",
        reasons: [],
        steps: "open:done fill:done submit:done",
        cause: null,
        screenshot: "private/fill-only/run/1.png",
      },
    ]);
    expect(table.split("\n")).toEqual([
      "# | site  | stopped at          | reasons | browser steps                   | cause | screenshot                 ",
      "--|-------|---------------------|---------|---------------------------------|-------|----------------------------",
      "1 | ashby | filled, not pressed | -       | open:done fill:done submit:done | -     | private/fill-only/run/1.png",
    ]);
  });
});
