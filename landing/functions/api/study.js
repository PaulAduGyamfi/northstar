import { count, studyArm } from "../../study/counters.js";

export async function onRequest({ request, env }) {
  const arm = studyArm(env, request);
  if (!arm || request.headers.get("Origin") !== env.PUBLIC_ORIGIN)
    return new Response(null, { status: 403 });
  const goal = request.headers.get("X-Goal");
  // Conversions are recorded exclusively on a new insert by the waitlist handler.
  if (request.method !== "POST" || !["visit", "demo_open", "waitlist_open"].includes(goal)) {
    return new Response(null, { status: 400 });
  }
  // A bodyless POST can still have a stream in workerd. Reject any bytes without buffering.
  if (request.body) {
    for await (const chunk of request.body) {
      if (chunk.byteLength) return new Response(null, { status: 400 });
    }
  }
  return new Response(null, { status: (await count(env, arm, goal)) ? 204 : 503 });
}
