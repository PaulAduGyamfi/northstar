import { describe, expect, it } from "vitest";
import { type FillOnlyRunPorts, renderTable, runFillOnly, siteKind } from "./fill-only.js";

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
      return { ok: true, applicationId: "app-1" };
    },
    prepare: async () => ({ ok: true }),
    fill: async () => {
      calls.push("fill");
      return { kind: "filled", steps: "open:done fill:done submit:done", png: PNG };
    },
    keepScreenshot: async (n) => `private/fill-only/run/${n}.png`,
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
    expect(calls).toEqual(["profile:off", "job:https://example.com/a", "fill", "profile:on"]);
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
        return { ok: true, applicationId: "app-2" };
      },
    });
    const run = await runFillOnly(["https://example.com/a", "https://example.com/b"], ports);
    expect(run.kind === "done" && run.rows.map((r) => [r.stage, r.reasons, r.cause])).toEqual([
      ["save", ["threw"], "TypeError"],
      ["filled", [], null],
    ]);
  });

  it("records where each job stopped: saving, preparing or filling", async () => {
    const { ports } = fakes({
      job: async (url) =>
        url.endsWith("a")
          ? { ok: false, stage: "save", reasons: ["not_a_job"] }
          : { ok: true, applicationId: url },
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

describe("the fill-only table", () => {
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
