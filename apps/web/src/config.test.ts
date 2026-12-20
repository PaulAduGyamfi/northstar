import { describe, expect, it } from "vitest";
import { loadWebConfig } from "./config";

describe("loadWebConfig", () => {
  it("defaults the API origin to the local API", () => {
    expect(loadWebConfig({})).toEqual({ apiOrigin: "http://127.0.0.1:8787", waitlistUrl: null });
  });

  it("reads the landing site's https address for the preview's waitlist link (NS-540)", () => {
    expect(
      loadWebConfig({ NORTHSTAR_WAITLIST_URL: "https://northstar.example.com" }).waitlistUrl,
    ).toBe("https://northstar.example.com");
  });

  it("refuses a waitlist address that isn't an https origin, naming the setting", () => {
    expect(() => loadWebConfig({ NORTHSTAR_WAITLIST_URL: "http://northstar.example.com" })).toThrow(
      /^NORTHSTAR_WAITLIST_URL must be an https origin/,
    );
  });

  it("refuses an API origin with a path, naming the setting", () => {
    expect(() => loadWebConfig({ NORTHSTAR_API_ORIGIN: "http://127.0.0.1:8787/v1" })).toThrow(
      "NORTHSTAR_API_ORIGIN must be an http(s) origin such as http://127.0.0.1:8787",
    );
  });
});
