export function studyArm(env, request) {
  if (env.HEADLINE_STUDY !== "1" || env.PUBLIC_ORIGIN !== new URL(request.url).origin) return;
  const arm = request.headers.get("X-Headline");
  if (arm === "A" || arm === "B") return arm;
}

export async function count(env, arm, goal) {
  try {
    const result = await env.WAITLIST.prepare(
      "INSERT INTO headline_study (headline, goal, n) VALUES (?, ?, 1) " +
        "ON CONFLICT(headline, goal) DO UPDATE SET n = n + 1",
    )
      .bind(arm, goal)
      .run();
    if (result.success) return true;
  } catch {
    // Keep analytics failures separate from signups and never log request data.
  }
  console.error("headline_counter_unavailable");
  return false;
}
