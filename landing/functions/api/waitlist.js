import { sendConfirmation } from "../../email/send.js";
import { count, studyArm } from "../../study/counters.js";

const MAX_BYTES = 1024;

function reply(status) {
  const headers = { "Cache-Control": "no-store" };
  if (status === 405) headers.Allow = "POST";
  return Response.json({ ok: status === 200 }, { status, headers });
}

// Bound chunked bodies too, even when Content-Length is missing.
async function readBody(body) {
  const bytes = new Uint8Array(MAX_BYTES);
  let length = 0;
  for await (const chunk of body) {
    if (length + chunk.byteLength > MAX_BYTES) return;
    bytes.set(chunk, length);
    length += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
}

function validEmail(email) {
  if (!email || email.length > 254) return false;
  const [local, domain, ...extra] = email.split("@");
  if (!local || local.length > 64 || !domain || extra.length) return false;
  if (!local.split(".").every((part) => /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(part))) return false;
  const labels = domain.split(".");
  return (
    labels.length > 1 && labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  );
}

export async function onRequest({ request, env, waitUntil }) {
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return reply(403);
  const mediaType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") return reply(415);
  if (!request.body) return reply(400);

  let data;
  try {
    data = await readBody(request.body);
  } catch {
    return reply(400);
  }
  if (data === undefined) return reply(413);
  if (typeof data?.email !== "string" || data.website) return reply(400);
  const email = data.email.trim().toLowerCase();
  if (!validEmail(email)) return reply(400);
  if (!env.WAITLIST) return reply(503);

  let result;
  try {
    // The unique key handles concurrent submissions without disclosing membership.
    result = await env.WAITLIST.prepare(
      "INSERT INTO waitlist (email) VALUES (?) ON CONFLICT(email) DO NOTHING",
    )
      .bind(email)
      .run();
  } catch {
    return reply(503);
  }
  if (!result.success) return reply(503);
  const arm = studyArm(env, request);
  if (result.meta.changes === 1 && arm) waitUntil(count(env, arm, "signup"));
  // Only the winning insert can send. Local runs and preview hosts stay offline.
  if (
    result.meta.changes === 1 &&
    env.BREVO_API_KEY?.trim() &&
    env.WAITLIST_FROM_EMAIL?.trim() &&
    env.PUBLIC_ORIGIN === new URL(request.url).origin
  ) {
    waitUntil(sendConfirmation(env, email));
  }
  return reply(200);
}
