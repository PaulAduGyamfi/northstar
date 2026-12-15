// @northstar/api: the BFF the web app and the extension talk to (NS-156, system-design §2).

// The endpoints the beta acceptance test mounts beside the worker (NS-332): the Queue, the resume
// it sends, My applications and the feed, built the same way bin.ts builds them.
export { dbApprovalPorts } from "./approval-ports.js";
export { approvalEndpoints } from "./approvals.js";
export { authEndpoints, SESSION_COOKIE } from "./auth.js";
export { type ApiConfig, loadApiConfig } from "./config.js";
export {
  type AnyEndpoint,
  type Context,
  type Endpoint,
  endpoint,
  type Result,
} from "./endpoint.js";
// Paul's "I submitted it" on a handoff: its key and its move, for the fault-injection test (NS-372).
export { markHandoffSubmitted } from "./handoff-ports.js";
export { handoffSubmittedKey } from "./handoffs.js";
// Preference entry browser regression uses the same session endpoints as bin.ts.
export { jobPreferenceEndpoints } from "./job-preferences.js";
export { packageResumeEndpoints } from "./package-resume.js";
export { pipelineEndpoints } from "./pipeline.js";
export { createApi, MAX_BODY_BYTES } from "./server.js";
export {
  createSessions,
  keyMatches,
  SESSION_TTL_MS,
  type Sessions,
  THROTTLE_LIMIT,
  THROTTLE_WINDOW_MS,
} from "./sessions.js";
export { systemEndpoints } from "./system.js";
export { typedAnswerEndpoints } from "./typed-answers.js";
