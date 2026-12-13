import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Cached, session-only company logo lookup (`GET /company-logo?company=<name>`).
// Resolves candidate domains on the server (verified domains, suggestions, company job URLs, or a
// clean name fallback), fetches a raster icon from a fixed public favicon endpoint with strict
// domain validation, magic-byte checks, size limits, and minimum PNG resolution (rejecting 16x16
// generic globes), and serves it directly so the browser never talks to third-party hosts.

export type FetchedLogo = {
  contentType: "image/png" | "image/jpeg" | "image/webp" | "image/x-icon" | "image/gif";
  bytes: Uint8Array;
};

export type LogoPorts = {
  domains: (companyName: string) => Promise<string[]>;
  fetchLogo?: (domain: string) => Promise<FetchedLogo | null>;
  now?: () => number;
};

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const MAX_LOGO_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
const HIT_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MIN_PNG_DIM = 32;

// Detects raster image magic bytes and rejects SVGs, HTML error pages, and tiny 16x16 PNG globes.
export function inspectRasterLogo(bytes: Uint8Array): FetchedLogo["contentType"] | null {
  if (bytes.byteLength < 12 || bytes.byteLength > MAX_LOGO_BYTES) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR width/height at offsets 16..23
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width < MIN_PNG_DIM || height < MIN_PNG_DIM) return null;
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  // ICO: 00 00 01 00
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return "image/x-icon";
  }
  return null;
}

async function readBounded(res: Response, limit: number): Promise<Uint8Array | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function fetchPublicLogo(
  domain: string,
  fetchFn: typeof fetch = fetch,
): Promise<FetchedLogo | null> {
  if (!DOMAIN_RE.test(domain) || domain.length > 253) return null;
  const url = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
  try {
    const res = await fetchFn(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: "image/png,image/webp,image/jpeg,image/x-icon;q=0.8" },
    });
    if (!res.ok) return null;
    const bytes = await readBounded(res, MAX_LOGO_BYTES);
    if (!bytes) return null;
    const contentType = inspectRasterLogo(bytes);
    if (!contentType) return null;
    return { contentType, bytes };
  } catch {
    return null;
  }
}

type CacheEntry =
  | { hit: true; logo: FetchedLogo; expiresAt: number }
  | { hit: false; expiresAt: number };

const Output = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp", "image/x-icon", "image/gif"]),
  bytes: z.custom<Uint8Array>((v): v is Uint8Array => v instanceof Uint8Array),
});

export function logoEndpoints(ports: LogoPorts): AnyEndpoint[] {
  const cache = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<FetchedLogo | null>>();
  const now = ports.now ?? Date.now;
  const fetchLogo = ports.fetchLogo ?? fetchPublicLogo;

  const setCache = (key: string, entry: CacheEntry) => {
    if (cache.has(key)) cache.delete(key);
    else if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, entry);
  };

  async function resolveLogo(companyName: string): Promise<FetchedLogo | null> {
    const key = companyName.trim().toLowerCase();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now()) {
      return cached.hit ? cached.logo : null;
    }
    const existing = inflight.get(key);
    if (existing) return existing;

    const task = (async (): Promise<FetchedLogo | null> => {
      let domains: string[];
      try {
        domains = await ports.domains(companyName);
      } catch {
        return null;
      }
      for (const domain of domains) {
        if (!DOMAIN_RE.test(domain)) continue;
        const logo = await fetchLogo(domain);
        if (logo) {
          setCache(key, { hit: true, logo, expiresAt: now() + HIT_TTL_MS });
          return logo;
        }
      }
      setCache(key, { hit: false, expiresAt: now() + MISS_TTL_MS });
      return null;
    })().finally(() => {
      inflight.delete(key);
    });

    inflight.set(key, task);
    return task;
  }

  const get = endpoint({
    method: "GET",
    path: "/company-logo",
    auth: "session",
    input: z.object({ company: z.string().trim().min(1).max(200) }),
    output: Output,
    binary: (body) => ({
      contentType: body.contentType,
      bytes: body.bytes,
      cacheControl: "private, max-age=86400",
    }),
    handler: async ({ company }) => {
      const logo = await resolveLogo(company);
      if (!logo) return { ok: false, status: 404, error: "not_found" };
      return { ok: true, body: logo };
    },
  });

  return [get];
}
