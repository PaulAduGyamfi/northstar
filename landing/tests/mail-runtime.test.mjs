import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

test("Cloudflare can contact the mail provider with production compatibility settings", async (t) => {
  const config = JSON.parse(readFileSync("wrangler.template.json", "utf8"));
  const requests = [];
  // Use Wrangler's local worker runtime. Node's fetch accepts redirect modes that older
  // Workers compatibility dates reject before a single request reaches the network.
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      name: "confirmation-test",
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags ?? [],
      modules: [
        {
          type: "ESModule",
          path: "test.js",
          contents: `import { sendConfirmation } from "./email/send.js";
            export default {
              async fetch() {
                await sendConfirmation({
                  PUBLIC_ORIGIN: "https://northstar.example",
                  WAITLIST_FROM_EMAIL: "team@example.org",
                  BREVO_API_KEY: crypto.randomUUID()
                }, "recipient@example.com");
                return new Response(null, { status: 204 });
              }
            };`,
        },
        { type: "ESModule", path: "email/send.js" },
        { type: "ESModule", path: "email/confirmation.js" },
      ],
      outboundService: async (request) => {
        requests.push({ url: request.url, method: request.method });
        return new Response(null, { status: 201 });
      },
    }),
  );
  t.after(() => worker.dispose());
  const response = await worker.dispatchFetch("https://northstar.example/");
  assert.equal(response.status, 204);
  assert.deepEqual(requests, [{ url: "https://api.brevo.com/v3/smtp/email", method: "POST" }]);
});
