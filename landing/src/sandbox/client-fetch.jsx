import { PROFILE_SWITCH } from "@web/src/send-for-me";
import { interviewApi } from "./inbox";
import { go } from "./navigation";
import { resumeBody } from "./review";
import { act, snapshot } from "./state";

export const TIMED_OUT_MESSAGE = "Try the sample again.";
export const isTimeout = () => false;
export function loops() {
  return {
    lastBoardScan: new Date().toISOString(),
    loops: ["board_poll", "discovery_seed"].map((key) => ({
      key,
      everyMinutes: 5,
      setting: { key, on: true },
      lastPass: { outcome: "ran", minutesAgo: 1 },
    })),
  };
}
// Boundary for the actual UI's data requests. No fallback to HTTP, even for new controls.
export async function apiFetch(path, init) {
  const { items, scanStart, hasScanned } = snapshot();
  if (path === "/api/jobs/queue") {
    const { jobId } = JSON.parse(init.body);
    act(jobId, "prepare");
    go("/pipeline/" + jobId);
    return Response.json({ result: "added" });
  }
  if (path === "/api/system/kill-switches" && init?.method === "POST") {
    const { subsystem, enabled } = JSON.parse(init.body);
    if (subsystem === PROFILE_SWITCH && typeof enabled === "boolean") {
      act(null, "automatic", enabled);
      return Response.json({ ok: true });
    }
  }
  if (path === "/api/system/loops") return Response.json(loops());
  if (path === "/api/system/manual-scan") {
    if (init?.method === "POST") {
      act(null, "scan");
      return Response.json({ ok: true });
    }
    if (!scanStart && !hasScanned) return Response.json({ state: "idle" });
    const count = scanStart ? Math.min(11, 1 + Math.floor((Date.now() - scanStart) / 300)) : 12;
    const state = scanStart ? "running" : "done";
    return Response.json({
      state,
      linkedin: { state, total: 12, checked: count, listings: count > 5 ? 2 : 1 },
    });
  }
  if (path.startsWith("/api/interviews/")) return interviewApi(path, init, items, act);
  if (path.startsWith("/api/approvals/resume?")) {
    const id = new URLSearchParams(path.split("?")[1]).get("requestId");
    const match = items.find((item) => item.id === id);
    if (match) return Response.json(resumeBody(match));
  }
  return Response.json({ error: "outside_demo" }, { status: 404 });
}
