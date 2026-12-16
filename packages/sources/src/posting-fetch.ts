import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { type FetchDeps, FetchRefused, isPublicAddress, MAX_BYTES } from "./fetch.js";
import { termsFor } from "./terms.js";

// The saved employer link is untrusted. Use this transport only through safeFetch,
// once per posting. Connect to an address from that exact DNS answer while TLS
// still authenticates the original hostname. Never forward browser/API headers.
export function postingFetch(signal: AbortSignal): FetchDeps {
  const addresses = new Map<string, string>();
  return {
    async resolve(host) {
      signal.throwIfAborted();
      addresses.delete(host);
      const resolver = new Resolver({ timeout: 2500, tries: 1 });
      const cancel = () => resolver.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        const answers = await Promise.allSettled([
          resolver.resolve4(host),
          resolver.resolve6(host),
        ]);
        const ips = answers.flatMap((answer) =>
          answer.status === "fulfilled" ? answer.value : [],
        );
        if (ips[0] && ips.every(isPublicAddress)) addresses.set(host, ips[0]);
        return ips;
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    },
    async fetch(input, init) {
      const url = new URL(String(input));
      const ip = addresses.get(url.hostname);
      addresses.delete(url.hostname);
      if (
        !ip ||
        !isPublicAddress(ip) ||
        url.protocol !== "https:" ||
        url.port ||
        url.username ||
        url.password ||
        termsFor(url.href).terms === "prohibited" ||
        (init?.method && init.method !== "GET") ||
        init?.body
      )
        throw new FetchRefused("Not a public posting", "invalid_link");
      const deadline = AbortSignal.any([
        signal,
        AbortSignal.timeout(8000),
        ...(init?.signal ? [init.signal] : []),
      ]);
      deadline.throwIfAborted();
      const family = isIP(ip);
      return new Promise<Response>((resolve, reject) => {
        const stream = request(
          url,
          {
            agent: false,
            family,
            lookup: (_host, _opts, cb) => cb(null, ip, family),
            method: "GET",
            headers: { accept: "text/html,application/json;q=0.9" },
            signal: deadline,
          },
          (res) => {
            const status = res.statusCode ?? 0;
            // Don't follow or even return Location. Never visit an application,
            // login screen or redirect destination named by the response.
            if (status !== 200 || Number(res.headers["content-length"]) > MAX_BYTES) {
              res.destroy();
              if (status === 200) return reject(new FetchRefused("Posting too large", "too_large"));
              return resolve(
                new Response(null, { status: status >= 200 && status <= 599 ? status : 502 }),
              );
            }
            resolve(
              new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
                status,
                headers: { "content-type": res.headers["content-type"] ?? "" },
              }),
            );
          },
        );
        stream.on("error", reject);
        stream.end();
      });
    },
  };
}
