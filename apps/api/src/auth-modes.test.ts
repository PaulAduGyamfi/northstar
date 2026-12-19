import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiConfig } from "./config.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";

// Which endpoints run without a session (NS-525, ADR-0081 item 6). `"public"` is the card's own
// read and (NS-540, ADR-0086 item 2) the preview's one POST, nothing else; `"none"` is sign-in, passkeys and the Google callbacks, by name, so no new
// endpoint without a session can read Paul's data unnoticed.

const SRC = new URL(".", import.meta.url);

// Each non-test source file's count of `auth: "<mode>"`.
function filesUsing(mode: string): Record<string, number> {
  const out: Record<string, number> = {};
  // Every folder under src/, so a file in a subfolder can't slip past either.
  for (const file of readdirSync(SRC, { recursive: true }).map(String)) {
    // endpoint.ts defines the modes; it names every one in its type. Test helpers serve nothing.
    if (!file.endsWith(".ts") || file.endsWith(".test.ts") || file === "endpoint.ts") continue;
    if (file.startsWith("test/")) continue;
    const text = readFileSync(new URL(file, SRC), "utf8");
    // Any spacing and either quote, so a reformatted line can't slip past.
    const n = text.match(new RegExp(`auth:\\s*["']${mode}["']`, "g"))?.length ?? 0;
    if (n > 0) out[file] = n;
  }
  return out;
}

describe("endpoints without a session (NS-525)", () => {
  it("are public only in the card's own file and the preview's", () => {
    expect(filesUsing("public")).toEqual({ "public-card.ts": 2, "public-dna.ts": 1 });
  });

  it("are open only for sign-in, passkeys and the Google callbacks", () => {
    expect(filesUsing("none")).toEqual({
      "auth.ts": 1,
      "passkeys.ts": 2,
      "google-connect.ts": 1,
    });
  });
});

describe("the server's public routes (NS-525)", () => {
  const config: ApiConfig = { signinKeySha256: "0".repeat(64), port: 1, webOrigin: "http://x" };
  const page = {
    input: z.object({}),
    output: z.object({}),
    handler: async () => ({ ok: true as const, body: {} }),
  };
  const build = (ep: AnyEndpoint) => () =>
    createServer().on(
      "request",
      createApi({ config, sessions: createSessions(() => 0), extra: [ep] }),
    );

  it("refuses a route template on an endpoint that isn't public", () => {
    expect(build(endpoint({ ...page, method: "GET", path: "/p/:token", auth: "session" }))).toThrow(
      "public routes are templates only",
    );
  });

  it("refuses a route template on an endpoint open without a session", () => {
    expect(build(endpoint({ ...page, method: "GET", path: "/p/:token", auth: "none" }))).toThrow(
      "public routes are templates only",
    );
  });

  it("refuses a page on an endpoint that isn't public", () => {
    expect(
      build(
        endpoint({
          ...page,
          method: "GET",
          path: "/card",
          auth: "session",
          page: () => ({ contentType: "image/svg+xml", text: "" }),
        }),
      ),
    ).toThrow("only a public endpoint is a page");
  });

  it("refuses a public endpoint that isn't a GET page", () => {
    expect(build(endpoint({ ...page, method: "POST", path: "/p/:token", auth: "public" }))).toThrow(
      "a public endpoint is a GET page",
    );
  });

  it("refuses a public endpoint on a fixed path", () => {
    expect(
      build(
        endpoint({
          ...page,
          method: "GET",
          path: "/p/card",
          auth: "public",
          page: () => ({ contentType: "image/svg+xml", text: "" }),
        }),
      ),
    ).toThrow("public routes are templates only");
  });

  // The one named public POST (NS-540, ADR-0086 item 2), admitted before its body is read.
  const admit = () => () => {};

  it("allows the preview's one public POST with admission", () => {
    expect(
      build(endpoint({ ...page, method: "POST", path: "/try/career-dna", auth: "public", admit })),
    ).not.toThrow();
  });

  it("refuses a second public POST, even with admission", () => {
    expect(
      build(endpoint({ ...page, method: "POST", path: "/try/other", auth: "public", admit })),
    ).toThrow("a public endpoint is a GET page");
  });

  it("refuses the preview's POST without admission", () => {
    expect(
      build(endpoint({ ...page, method: "POST", path: "/try/career-dna", auth: "public" })),
    ).toThrow("a public endpoint is a GET page");
  });

  it("refuses the preview's POST as a page", () => {
    expect(
      build(
        endpoint({
          ...page,
          method: "POST",
          path: "/try/career-dna",
          auth: "public",
          admit,
          page: () => ({ contentType: "image/svg+xml", text: "" }),
        }),
      ),
    ).toThrow("a public endpoint is a GET page");
  });

  it("refuses admission on any endpoint but the public POST", () => {
    expect(
      build(endpoint({ ...page, method: "POST", path: "/try/career-dna", auth: "session", admit })),
    ).toThrow("only the public POST admits");
  });
});
