import { DEFAULT_RECEIPT_CONFIRM_MINUTES, MAX_RECEIPT_CONFIRM_MINUTES } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "./config.js";

// The worker process's settings (NS-225). Errors name the setting, never its value.

describe("loadWorkerConfig's Google reads (NS-320 slice 3)", () => {
  const client = {
    GOOGLE_READS_OAUTH_CLIENT_ID: "1-test.apps.googleusercontent.com",
    GOOGLE_READS_OAUTH_CLIENT_SECRET: "test-secret",
  };

  it("is off unless both the reads client and the vault key's file are set", () => {
    expect([
      loadWorkerConfig({}, "UTC").googleReads,
      loadWorkerConfig(client, "UTC").googleReads,
      loadWorkerConfig({ VAULT_MASTER_KEY_FILE: "/keys/test.key" }, "UTC").googleReads,
      loadWorkerConfig({ ...client, VAULT_MASTER_KEY_FILE: "change-me" }, "UTC").googleReads,
    ]).toEqual([null, null, null, null]);
  });

  it("reads the client and the key's file when both are set", () => {
    expect(
      loadWorkerConfig({ ...client, VAULT_MASTER_KEY_FILE: "/keys/test.key" }, "UTC").googleReads,
    ).toEqual({
      client: { clientId: client.GOOGLE_READS_OAUTH_CLIENT_ID, clientSecret: "test-secret" },
      vaultKeyFile: "/keys/test.key",
    });
  });

  it("stops at start on a half-set client, naming the settings", () => {
    expect(() =>
      loadWorkerConfig(
        { GOOGLE_READS_OAUTH_CLIENT_ID: client.GOOGLE_READS_OAUTH_CLIENT_ID },
        "UTC",
      ),
    ).toThrow("GOOGLE_READS_OAUTH_CLIENT_ID and GOOGLE_READS_OAUTH_CLIENT_SECRET must both be set");
  });
});

describe("loadWorkerConfig", () => {
  it("defaults to the local Temporal, the default namespace and the browser pool off", () => {
    const c = loadWorkerConfig({});
    expect([c.temporalAddress, c.temporalNamespace, c.applyBrowser]).toEqual([
      "127.0.0.1:7233",
      "default",
      { on: false },
    ]);
  });

  it.each(["127.0.0.1:7233", "127.0.0.1:17233", "[::1]:7233"])(
    "accepts a loopback address (%s)",
    (TEMPORAL_ADDRESS) => {
      expect(loadWorkerConfig({ TEMPORAL_ADDRESS }).temporalAddress).toBe(TEMPORAL_ADDRESS);
    },
  );

  it.each([
    "temporal.example.com:7233",
    "localhost:7233",
    "10.0.0.5:7233",
    "127.0.0.1",
    "127.0.0.1:0",
    "127.0.0.1:70000",
  ])(
    "refuses an address off this machine or without a valid port (%s), naming only the setting",
    (TEMPORAL_ADDRESS) => {
      const thrown = (() => {
        try {
          loadWorkerConfig({ TEMPORAL_ADDRESS });
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      })();
      expect(thrown).toBe("TEMPORAL_ADDRESS: host:port on this machine (127.0.0.1 or [::1])");
    },
  );

  it("refuses a namespace with other characters", () => {
    expect(() => loadWorkerConfig({ TEMPORAL_NAMESPACE: "ns with spaces" })).toThrow(
      "TEMPORAL_NAMESPACE: 1 to 64 letters, digits, '.', '_' or '-'",
    );
  });

  it("opens a visible window for a site's check only when WORKER_VISIBLE_CHECK_BROWSER is on", () => {
    expect(
      [{}, { WORKER_VISIBLE_CHECK_BROWSER: "off" }, { WORKER_VISIBLE_CHECK_BROWSER: "on" }].map(
        (e) => loadWorkerConfig(e).visibleCheckBrowser,
      ),
    ).toEqual([false, false, true]);
    expect(() => loadWorkerConfig({ WORKER_VISIBLE_CHECK_BROWSER: "yes" })).toThrow(
      "WORKER_VISIBLE_CHECK_BROWSER: on or off",
    );
  });

  it("turns the browser pool on only with the installed Chromium's absolute path", () => {
    expect(
      loadWorkerConfig({
        WORKER_APPLY_BROWSER: "on",
        WORKER_CHROMIUM_PATH: "/opt/chromium/chrome",
      }).applyBrowser,
    ).toEqual({ on: true, chromiumPath: "/opt/chromium/chrome" });
  });

  it.each([{}, { WORKER_CHROMIUM_PATH: "chrome" }])(
    "refuses the browser pool on without an absolute Chromium path (%o)",
    (extra) => {
      expect(() => loadWorkerConfig({ WORKER_APPLY_BROWSER: "on", ...extra })).toThrow(
        "WORKER_CHROMIUM_PATH: the installed Chromium's absolute path, which sending applications needs",
      );
    },
  );

  it("refuses a relative WORKER_CHROMIUM_PATH even while sending is off, since the app may turn it on", () => {
    expect(() => loadWorkerConfig({ WORKER_CHROMIUM_PATH: "chrome" })).toThrow(
      "WORKER_CHROMIUM_PATH: the installed Chromium's absolute path, which sending applications needs",
    );
  });

  it("keeps the named Chromium while sending is off in the settings file (NS-319 slice 2)", () => {
    const c = loadWorkerConfig({ WORKER_CHROMIUM_PATH: "/opt/chromium/chrome" });
    expect([c.applyBrowser, c.chromiumPath]).toEqual([{ on: false }, "/opt/chromium/chrome"]);
  });

  it("refuses any other value for the browser pool, without echoing it", () => {
    expect(() => loadWorkerConfig({ WORKER_APPLY_BROWSER: "yes-please" })).toThrow(
      /^WORKER_APPLY_BROWSER: on or off$/,
    );
  });

  it("keeps the pool limits and apply pacing from their own loaders", () => {
    const c = loadWorkerConfig({ WORKER_PIPELINE_CONCURRENCY: "2", APPLY_DAILY_CAP: "10" });
    expect([c.pools.pipeline, c.applyLimits.dailyCap]).toEqual([2, 10]);
  });

  it("keeps the job pipeline off by default, and on takes a daily cap of 25 unless set (NS-280)", () => {
    expect([
      loadWorkerConfig({}).jobPipeline,
      loadWorkerConfig({ WORKER_JOB_PIPELINE: "on" }).jobPipeline,
      loadWorkerConfig({ WORKER_JOB_PIPELINE: "on", WORKER_QUEUE_DAILY_CAP: "25" }).jobPipeline,
      loadWorkerConfig({ WORKER_JOB_PIPELINE: "off", WORKER_QUEUE_DAILY_CAP: "99" }).jobPipeline,
    ]).toEqual([
      { on: false },
      { on: true, dailyCap: 25 },
      { on: true, dailyCap: 25 },
      { on: false },
    ]);
  });

  it.each(["0", "26", "2.5", "-1", "five"])(
    "refuses a daily cap outside 1 to 25 (%s), without echoing it",
    (WORKER_QUEUE_DAILY_CAP) => {
      expect(() => loadWorkerConfig({ WORKER_JOB_PIPELINE: "on", WORKER_QUEUE_DAILY_CAP })).toThrow(
        /^WORKER_QUEUE_DAILY_CAP: a whole number from 1 to 25$/,
      );
    },
  );

  it("refuses any other value for the job pipeline", () => {
    expect(() => loadWorkerConfig({ WORKER_JOB_PIPELINE: "yes" })).toThrow(
      /^WORKER_JOB_PIPELINE: on or off$/,
    );
  });

  it("reads the ALERT_* defaults for the board poll, which Paul turns on in the app (NS-351)", () => {
    expect([
      loadWorkerConfig({}, "UTC").boardPoll,
      loadWorkerConfig(
        {
          ALERT_QUIET_HOURS: "off",
          ALERT_TIME_ZONE: "America/New_York",
          ALERT_TIER1_IN_QUIET_HOURS: "false",
        },
        "UTC",
      ).boardPoll,
    ]).toEqual([
      {
        alerts: {
          quiet: { start: 22 * 60, end: 7 * 60 },
          timeZone: "UTC",
          tier1InQuietHours: true,
        },
        alertProblem: null,
      },
      {
        alerts: { quiet: null, timeZone: "America/New_York", tier1InQuietHours: false },
        alertProblem: null,
      },
    ]);
  });

  it("refuses a DISCOVERY_SEED that isn't on or off, naming it, so a typo never reads as on", () => {
    const messages = ["false", "0"].map((value) => {
      try {
        loadWorkerConfig({ DISCOVERY_SEED: value });
        return "loaded";
      } catch (error) {
        return (error as Error).message;
      }
    });
    expect(messages).toEqual(["DISCOVERY_SEED: on or off", "DISCOVERY_SEED: on or off"]);
  });

  it("keeps DISCOVERY_SEED=off as the starting setting", () => {
    expect(loadWorkerConfig({ DISCOVERY_SEED: "off" }, "UTC").featureEnv.discovery_seed).toBe(
      "off",
    );
  });

  it("keeps WORKER_BOARD_POLL as the starting setting the app's setting falls back to", () => {
    expect([
      loadWorkerConfig({}, "UTC").featureEnv.board_poll,
      loadWorkerConfig({ WORKER_BOARD_POLL: "on" }, "UTC").featureEnv.board_poll,
    ]).toEqual([undefined, "on"]);
  });

  it("names a bad ALERT_* setting without its value and starts anyway, sending no alerts", () => {
    expect(loadWorkerConfig({ ALERT_TIME_ZONE: "Not/AZone" }, "UTC").boardPoll).toEqual({
      alerts: null,
      alertProblem: "ALERT_TIME_ZONE",
    });
  });

  it("refuses any other value for the board poll", () => {
    expect(() => loadWorkerConfig({ WORKER_BOARD_POLL: "yes" })).toThrow(
      /^WORKER_BOARD_POLL: on or off$/,
    );
  });

  it("keeps answer drafts off by default without reading the Claude key (NS-281)", () => {
    expect(loadWorkerConfig({ ANTHROPIC_API_KEY: "change-me" }).answerDrafts).toEqual({
      on: false,
    });
  });

  it("turns answer drafts on with the Claude key and the spend caps", () => {
    expect(
      loadWorkerConfig({
        WORKER_ANSWER_DRAFTS: "on",
        ANTHROPIC_API_KEY: "test-key",
        LLM_DAILY_CAP_USD: "5",
      }).answerDrafts,
    ).toEqual({
      on: true,
      llm: { apiKey: "test-key" },
      budget: { dailyUsd: 5, monthlyUsd: null },
    });
  });

  it("reads the Claude key and caps while drafting is off, so the app can turn it on (NS-319 slice 3)", () => {
    expect(
      loadWorkerConfig({ ANTHROPIC_API_KEY: "test-key", LLM_MONTHLY_CAP_USD: "40" }).draftingLlm,
    ).toEqual({ llm: { apiKey: "test-key" }, budget: { dailyUsd: null, monthlyUsd: 40 } });
  });

  it("reads each route's own daily cap with the spend caps (NS-362)", () => {
    expect(
      loadWorkerConfig({
        ANTHROPIC_API_KEY: "test-key",
        LLM_ROUTE_DAILY_CAPS_USD: "answer-draft=1.50",
      }).draftingLlm,
    ).toEqual({
      llm: { apiKey: "test-key" },
      budget: { dailyUsd: null, monthlyUsd: null, routeDailyUsd: { "answer-draft": 1.5 } },
    });
  });

  it("refuses a malformed spend cap at start whenever a key is set, even while drafting is off", () => {
    expect(() =>
      loadWorkerConfig({ ANTHROPIC_API_KEY: "test-key", LLM_DAILY_CAP_USD: "lots" }),
    ).toThrow(/^LLM_DAILY_CAP_USD/);
  });

  it("has no drafting key while the key is unset or still the placeholder", () => {
    expect([
      loadWorkerConfig({}).draftingLlm,
      loadWorkerConfig({ ANTHROPIC_API_KEY: "change-me" }).draftingLlm,
    ]).toEqual([null, null]);
  });

  it("refuses answer drafts on without a key, and any other value, naming the setting only", () => {
    expect(() => loadWorkerConfig({ WORKER_ANSWER_DRAFTS: "on" })).toThrow(
      /^ANTHROPIC_API_KEY is missing$/,
    );
    expect(() => loadWorkerConfig({ WORKER_ANSWER_DRAFTS: "yes" })).toThrow(
      /^WORKER_ANSWER_DRAFTS: on or off$/,
    );
  });
});

describe("the embedding key (NS-355)", () => {
  it("is null without a real OpenAI key, so the board poll never embeds", () => {
    expect([
      loadWorkerConfig({}, "UTC").embedding,
      loadWorkerConfig({ OPENAI_API_KEY: "change-me" }, "UTC").embedding,
    ]).toEqual([null, null]);
  });

  it("carries the key and the shared spend caps when a key is set", () => {
    expect(
      loadWorkerConfig({ OPENAI_API_KEY: "test-key", LLM_MONTHLY_CAP_USD: "40" }, "UTC").embedding,
    ).toEqual({ apiKey: "test-key", budget: { dailyUsd: null, monthlyUsd: 40 } });
  });
});

describe("the prep planning settings (NS-355 slice 2)", () => {
  // NS-427 item 3: on by default once Paul named a zone (was "is off by default, whatever the prep
  // settings say", which expected { config: null, problem: null } here).
  it("is on by default when Paul named a zone, planning 09:00 to 17:00 in it", () => {
    expect(loadWorkerConfig({ PREP_TIME_ZONE: "America/Chicago" }, "UTC").prep).toEqual({
      config: {
        timeZone: "America/Chicago",
        workingHours: { start: 540, end: 1020 },
        bufferMinutes: 15,
      },
      problem: null,
    });
  });

  it("is on by default with only ALERT_TIME_ZONE named, in that zone", () => {
    expect(loadWorkerConfig({ ALERT_TIME_ZONE: "Asia/Tokyo" }, "UTC").prep?.config?.timeZone).toBe(
      "Asia/Tokyo",
    );
  });

  it("stays off and names nothing when no zone is named and WORKER_PREP_PLAN is unset", () => {
    expect(loadWorkerConfig({}, "Europe/London").prep).toEqual({ config: null, problem: null });
  });

  it("stays off with WORKER_PREP_PLAN=off, whatever zone is named", () => {
    expect(
      loadWorkerConfig(
        { WORKER_PREP_PLAN: "off", PREP_TIME_ZONE: "America/Chicago", ALERT_TIME_ZONE: "UTC" },
        "UTC",
      ).prep,
    ).toEqual({ config: null, problem: null });
  });

  it("names a bad zone when it is on by default, and plans nothing", () => {
    expect(loadWorkerConfig({ ALERT_TIME_ZONE: "Mars/Base" }, "UTC").prep).toEqual({
      config: null,
      problem: "ALERT_TIME_ZONE",
    });
  });

  it("plans 09:00 to 17:00 in the zone Paul named, PREP_TIME_ZONE over ALERT_TIME_ZONE", () => {
    const on = { WORKER_PREP_PLAN: "on" };
    expect([
      loadWorkerConfig(
        { ...on, PREP_TIME_ZONE: "America/Chicago", ALERT_TIME_ZONE: "Asia/Tokyo" },
        "UTC",
      ).prep,
      loadWorkerConfig({ ...on, ALERT_TIME_ZONE: "Asia/Tokyo" }, "UTC").prep?.config?.timeZone,
    ]).toEqual([
      {
        config: {
          timeZone: "America/Chicago",
          workingHours: { start: 540, end: 1020 },
          bufferMinutes: 15,
        },
        problem: null,
      },
      "Asia/Tokyo",
    ]);
  });

  it("never plans in the machine's zone: on with no zone named starts nothing and names PREP_TIME_ZONE", () => {
    expect(loadWorkerConfig({ WORKER_PREP_PLAN: "on" }, "Europe/London").prep).toEqual({
      config: null,
      problem: "PREP_TIME_ZONE",
    });
  });

  it("names a bad setting without stopping the worker, and plans nothing", () => {
    const on = { WORKER_PREP_PLAN: "on", PREP_TIME_ZONE: "UTC" };
    expect([
      loadWorkerConfig({ ...on, PREP_WORKING_HOURS: "late" }, "UTC").prep,
      loadWorkerConfig({ WORKER_PREP_PLAN: "on", ALERT_TIME_ZONE: "Mars/Base" }, "UTC").prep,
      loadWorkerConfig({ ...on, PREP_BUFFER_MINUTES: "500" }, "UTC").prep,
    ]).toEqual([
      { config: null, problem: "PREP_WORKING_HOURS" },
      { config: null, problem: "ALERT_TIME_ZONE" },
      { config: null, problem: "PREP_BUFFER_MINUTES" },
    ]);
  });

  it("stops the worker at start on a WORKER_PREP_PLAN that is neither on nor off", () => {
    expect(() => loadWorkerConfig({ WORKER_PREP_PLAN: "yes" }, "UTC")).toThrow(
      "WORKER_PREP_PLAN: on or off",
    );
  });
});

describe("drafted cover letters (NS-390)", () => {
  it("keeps WORKER_COVER_LETTERS only as the starting setting's text", () => {
    expect([
      loadWorkerConfig({}, "UTC").featureEnv.cover_letters,
      loadWorkerConfig({ WORKER_COVER_LETTERS: "off" }, "UTC").featureEnv.cover_letters,
      loadWorkerConfig({ WORKER_COVER_LETTERS: "on" }, "UTC").featureEnv.cover_letters,
    ]).toEqual([undefined, "off", "on"]);
  });

  it("stops the worker at start on a WORKER_COVER_LETTERS that is neither on nor off", () => {
    expect(() => loadWorkerConfig({ WORKER_COVER_LETTERS: "yes" }, "UTC")).toThrow(
      "WORKER_COVER_LETTERS: on or off",
    );
  });

  // NS-604 (ADR-0101): the mail-receipt confirmation window.
  it("defaults the receipt confirmation window to two hours", () => {
    expect(loadWorkerConfig({}, "UTC").receiptConfirmMinutes).toBe(DEFAULT_RECEIPT_CONFIRM_MINUTES);
  });

  it("takes a whole-minute receipt confirmation window", () => {
    expect(
      loadWorkerConfig({ WORKER_RECEIPT_CONFIRM_MINUTES: "30" }, "UTC").receiptConfirmMinutes,
    ).toBe(30);
  });

  it.each(["-5", "2.5", "x", String(MAX_RECEIPT_CONFIRM_MINUTES + 1)])(
    "stops the worker at start on a receipt confirmation window that isn't 0 to the cap (%s)",
    (WORKER_RECEIPT_CONFIRM_MINUTES) => {
      expect(() => loadWorkerConfig({ WORKER_RECEIPT_CONFIRM_MINUTES }, "UTC")).toThrow(
        `WORKER_RECEIPT_CONFIRM_MINUTES: a whole number of minutes from 0 to ${MAX_RECEIPT_CONFIRM_MINUTES}`,
      );
    },
  );
});
