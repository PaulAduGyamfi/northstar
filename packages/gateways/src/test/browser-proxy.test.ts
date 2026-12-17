import { chromium } from "playwright-core";
import { describe, expect, it } from "vitest";
import { POSITIVE_CONTROL, positiveControl, proxyProblem } from "./browser-proxy.js";

describe("the test browser's proxy guard", () => {
  it("refuses a launch with no proxy before any browser starts", async () => {
    await expect(chromium.launch({ executablePath: "/nonexistent/chromium" })).rejects.toThrow(
      "chromium.launch in a test needs a dead loopback proxy (no proxy option), so nothing reaches the network",
    );
  });

  it("refuses a persistent context with no proxy", async () => {
    await expect(chromium.launchPersistentContext("/nonexistent/profile", {})).rejects.toThrow(
      "chromium.launchPersistentContext in a test needs a dead loopback proxy (no proxy option), so nothing reaches the network",
    );
  });

  it("names each kind of proxy that doesn't keep the browser on this machine", () => {
    expect([
      proxyProblem(undefined),
      proxyProblem({ proxy: {} }),
      proxyProblem({ proxy: { server: "not a url" } }),
      proxyProblem({ proxy: { server: "http://proxy.example.com:8080" } }),
    ]).toEqual([
      "no proxy option",
      "no proxy server",
      "a proxy server that isn't a URL",
      "a proxy server off this machine",
    ]);
  });

  it("refuses a loopback proxy that a bypass list, an argument or dropped defaults get around", () => {
    const server = "http://127.0.0.1:1";
    expect([
      proxyProblem({ proxy: { server, bypass: "*" } }),
      proxyProblem({ proxy: { server, bypass: "<-loopback>,*.example.com" } }),
      proxyProblem({ proxy: { server }, args: ["--no-proxy-server"] }),
      proxyProblem({ proxy: { server }, args: ["--proxy-server=http://proxy.example.com:8080"] }),
      proxyProblem({ proxy: { server }, args: ["--proxy-bypass-list=*"] }),
      proxyProblem({ proxy: { server }, ignoreDefaultArgs: true }),
      proxyProblem({ proxy: { server }, ignoreDefaultArgs: ["--proxy-server"] }),
      proxyProblem({ proxy: { server }, ignoreDefaultArgs: ["--proxy-bypass-list=<-loopback>"] }),
    ]).toEqual([
      "a bypass list naming hosts off this machine",
      "a bypass list naming hosts off this machine",
      "an argument that changes the proxy",
      "an argument that changes the proxy",
      "an argument that changes the proxy",
      "default arguments left out, which may drop the proxy",
      "default arguments left out, which may drop the proxy",
      "default arguments left out, which may drop the proxy",
    ]);
  });

  it("takes a loopback proxy, with a loopback-only bypass list and other arguments", () => {
    expect([
      proxyProblem({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1" } }),
      proxyProblem({ proxy: { server: "http://127.0.0.1:1" }, args: ["--disable-gpu"] }),
      proxyProblem({ proxy: { server: "http://127.0.0.1:1" }, ignoreDefaultArgs: [] }),
      proxyProblem({
        proxy: { server: "http://127.0.0.1:1" },
        ignoreDefaultArgs: ["--disable-features=Translate"],
        args: ["--disable-features=Translate,LocalNetworkAccessChecks"],
      }),
      proxyProblem({
        proxy: { server: "http://127.0.0.1:1" },
        ignoreDefaultArgs: ["--disable-background-networking"],
      }),
    ]).toEqual([null, null, null, null, null]);
  });

  it("refuses a dropped disabled-features list with no longer one in its place", () => {
    const server = "http://127.0.0.1:1";
    expect([
      proxyProblem({ proxy: { server }, ignoreDefaultArgs: ["--disable-features=Translate"] }),
      proxyProblem({
        proxy: { server },
        ignoreDefaultArgs: ["--disable-features=Translate"],
        args: ["--disable-features=Translate"],
      }),
    ]).toEqual([
      "disabled features left out with no longer list in their place",
      "disabled features left out with no longer list in their place",
    ]);
  });

  it("takes a loopback proxy", () => {
    expect([
      proxyProblem({ proxy: { server: "http://127.0.0.1:1" } }),
      proxyProblem({ proxy: { server: "http://localhost:1", bypass: "<-loopback>" } }),
      proxyProblem({ proxy: { server: "http://[::1]:1" } }),
    ]).toEqual([null, null, null]);
  });

  it("names only a listed positive control", () => {
    expect([
      positiveControl({ [POSITIVE_CONTROL]: "webrtc-without-proxy" }),
      positiveControl({ [POSITIVE_CONTROL]: "webtransport-without-proxy" }),
      positiveControl({ [POSITIVE_CONTROL]: "anything-else" }),
      positiveControl({ [POSITIVE_CONTROL]: "toString" }),
      positiveControl({ [Symbol("northstar.test.positiveControl")]: "webrtc-without-proxy" }),
      positiveControl({}),
      positiveControl(undefined),
    ]).toEqual([
      "webrtc-without-proxy",
      "webtransport-without-proxy",
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("refuses a launch with an unlisted positive control and no proxy", async () => {
    await expect(
      chromium.launch({
        executablePath: "/nonexistent/chromium",
        [POSITIVE_CONTROL]: "anything-else",
      } as Parameters<typeof chromium.launch>[0]),
    ).rejects.toThrow("chromium.launch in a test needs a dead loopback proxy (no proxy option)");
  });

  it("lets a listed positive control through to Playwright with no proxy", async () => {
    // The missing executable is Playwright's own refusal, after the guard let it through.
    await expect(
      chromium.launch({
        executablePath: "/nonexistent/chromium",
        [POSITIVE_CONTROL]: "webrtc-without-proxy",
      } as Parameters<typeof chromium.launch>[0]),
    ).rejects.toThrow("Failed to launch chromium because executable doesn't exist");
  });
});
