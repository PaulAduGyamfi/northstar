import { confirmation } from "./confirmation.js";

// Never trust a submitted host or recipient-supplied content for links in a message.
export async function sendConfirmation(env, email) {
  const id = crypto.randomUUID();
  const sender = { name: "Northstar", email: env.WAITLIST_FROM_EMAIL };
  let status = "unknown";
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        sender,
        replyTo: sender,
        to: [{ email }],
        headers: { idempotencyKey: id },
        ...confirmation(env.PUBLIC_ORIGIN),
      }),
    });
    if (response.status === 201) return;
    status = response.status;
  } catch {
    // The provider may already have accepted the message. Never resend on an uncertain outcome.
  }
  // Provider responses and exception details can contain email addresses.
  console.error({ event: "waitlist_confirmation_failed", trace_id: id, status });
}
