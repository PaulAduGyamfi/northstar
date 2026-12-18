import { fileURLToPath } from "node:url";
import { bundleWorkflowCode } from "@temporalio/worker";
import { describe, expect, it } from "vitest";

// Temporal's bundler builds workflow code for its deterministic sandbox and refuses Node
// built-ins and other modules a workflow may not use. Bundling here catches such an import
// without a Temporal server.
describe("the workflow bundle", () => {
  it("builds the registered workflows for Temporal's sandbox", async () => {
    const workflowsPath = fileURLToPath(new URL("./index.ts", import.meta.url));
    const { code } = await bundleWorkflowCode({ workflowsPath, logger: quiet });
    expect(code).toContain("submissionWorkflow");
    expect(code).toContain("staleClaimSweepWorkflow");
    // NS-213 slice 2: the decision relay.
    expect(code).toContain("packageSignalRelayWorkflow");
    // NS-193 slice 3: the handoff notifier.
    expect(code).toContain("handoffNotifyWorkflow");
    // NS-280 slice 2: the job pipeline.
    expect(code).toContain("jobPipelineWorkflow");
    // NS-280 slice 3: its starter.
    expect(code).toContain("jobPipelineStarterWorkflow");
    // NS-294: the board poll.
    expect(code).toContain("boardPollWorkflow");
    // NS-320 slice 3: Gmail and Calendar reads.
    expect(code).toContain("googleReadsWorkflow");
    // NS-355 slice 2: interview prep planning (ensureLoops starts it by this name).
    expect(code).toContain("prepPlanWorkflow");
    // NS-382: the daily discovery (ensureLoops starts it by this name).
    expect(code).toContain("discoverySeedWorkflow");
    // #794 item 31: the hourly posting check (ensureLoops starts it by this name).
    expect(code).toContain("postingCheckWorkflow");
    // NS-527: the job-data provider's poll (ensureLoops starts it by this name).
    expect(code).toContain("providerPollWorkflow");
  }, 60_000);
});

const noop = () => undefined;
const quiet = { log: noop, trace: noop, debug: noop, info: noop, warn: noop, error: noop };
