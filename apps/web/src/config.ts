import { z } from "zod";

export type WebConfig = {
  // Where the API listens. The browser never calls it directly: Next rewrites /api/* to it, and
  // server code asks it who is signed in.
  apiOrigin: string;
  // The landing site's address (NS-540, ADR-0086 item 10): the public preview's "Save it" links to
  // its waitlist. Optional; null leaves the link out.
  waitlistUrl: string | null;
};

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

const Env = z.object({
  NORTHSTAR_API_ORIGIN: z.string().regex(ORIGIN).default("http://127.0.0.1:8787"),
  NORTHSTAR_WAITLIST_URL: z.string().optional(),
});

// An https origin only, such as https://northstar.example.com.
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

// The one place the web app reads settings (AGENTS.md: one typed config module). It holds no
// secret: the web app only forwards Paul's session cookie to the API.
export function loadWebConfig(env: Record<string, string | undefined>): WebConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new Error("NORTHSTAR_API_ORIGIN must be an http(s) origin such as http://127.0.0.1:8787");
  }
  const waitlist = parsed.data.NORTHSTAR_WAITLIST_URL?.trim() ?? "";
  if (waitlist !== "" && !HTTPS_ORIGIN.test(waitlist)) {
    throw new Error("NORTHSTAR_WAITLIST_URL must be an https origin such as https://example.com");
  }
  return {
    apiOrigin: parsed.data.NORTHSTAR_API_ORIGIN,
    waitlistUrl: waitlist === "" ? null : waitlist,
  };
}

// The settings from this process's environment, for server code and next.config.ts.
export const webConfig = (): WebConfig => loadWebConfig(process.env);
