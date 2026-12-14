"use client";

import { useEffect, useState } from "react";

// Locally cached publisher icons, fetched from Google's favicon endpoint for the named domains.
// Only exact normalized company names resolve here. Other names use the authenticated proxy.
const domains = [
  "adobe.com",
  "affirm.com",
  "airbnb.com",
  "amazon.com",
  "apple.com",
  "atlassian.com",
  "canva.com",
  "cloudflare.com",
  "discord.com",
  "doordash.com",
  "dropbox.com",
  "figma.com",
  "github.com",
  "google.com",
  "intel.com",
  "linkedin.com",
  "meta.com",
  "microsoft.com",
  "netflix.com",
  "notion.so",
  "nvidia.com",
  "openai.com",
  "oracle.com",
  "paypal.com",
  "salesforce.com",
  "shopify.com",
  "slack.com",
  "spotify.com",
  "stripe.com",
  "t-mobile.com",
  "tesla.com",
  "twitch.tv",
  "uber.com",
  "vercel.com",
  "zoom.us",
];
const bundled = new Map(
  domains.map((domain) => [domain.split(".")[0]?.replaceAll("-", ""), domain]),
);
export function bundledLogo(name: string) {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/[, ]+(incorporated|inc|corp|corporation|llc|ltd)\.?$/, "")
    .replace(/[ .-]/g, "");
  const domain = bundled.get(
    key === "tmobileus" ? "tmobile" : key === "metaplatforms" ? "meta" : key,
  );
  return domain ? `/companies/${domain}.png` : null;
}

const PLACEHOLDERS = new Set(["unknown company", "untitled job", "job opening"]);

export function companyLogoHref(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "" || PLACEHOLDERS.has(trimmed.toLowerCase())) return null;
  return `/api/company-logo?company=${encodeURIComponent(trimmed)}`;
}

// The first letter of a company's name, for its round mark. A name with no letter or digit gets
// a dot, never a made-up letter.
export function monogramLetter(name: string): string {
  const first = [...name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch));
  return first ? first.toLocaleUpperCase("en") : "·";
}

// A row's mark is 40px (Paul's spec); the drawer's and page headers' are 56px.
const MONOGRAM_SIZES = { md: "size-10 text-row", lg: "size-14 text-head" } as const;

const logoStatusCache = new Map<string, "ok" | "miss">();
const inflightLoads = new Map<string, Promise<"ok" | "miss">>();

function preloadLogo(href: string): Promise<"ok" | "miss"> {
  const cached = logoStatusCache.get(href);
  if (cached) return Promise.resolve(cached);
  const existing = inflightLoads.get(href);
  if (existing) return existing;
  const promise = new Promise<"ok" | "miss">((resolve) => {
    const img = new window.Image();
    img.decoding = "async";
    img.onload = () => {
      const outcome: "ok" | "miss" = img.naturalWidth > 0 ? "ok" : "miss";
      if (outcome === "ok") logoStatusCache.set(href, outcome);
      resolve(outcome);
    };
    img.onerror = () => {
      logoStatusCache.delete(href);
      resolve("miss");
    };
    img.src = href;
  }).finally(() => {
    inflightLoads.delete(href);
  });
  inflightLoads.set(href, promise);
  return promise;
}

export function CompanyMark({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const local = bundledLogo(name);
  const [failed, setFailed] = useState<string | null>(null);
  const instant = local && local !== failed ? local : null;
  const href = instant ? null : companyLogoHref(name);
  const [loadedHref, setLoadedHref] = useState<string | null>(null);

  useEffect(() => {
    if (!href || typeof window === "undefined") {
      setLoadedHref(null);
      return;
    }
    const cached = logoStatusCache.get(href);
    if (cached === "ok") {
      setLoadedHref(href);
      return;
    }

    let active = true;
    void preloadLogo(href).then((outcome) => {
      if (active) setLoadedHref(outcome === "ok" ? href : null);
    });
    return () => {
      active = false;
    };
  }, [href]);

  const source = instant ?? (loadedHref === href ? loadedHref : null);
  if (source) {
    return (
      <span
        className={`monogram monogram-logo ${MONOGRAM_SIZES[size]}`}
        data-size={size}
        aria-hidden="true"
      >
        {/* biome-ignore lint/performance/noImgElement: session-authenticated API logo proxy with preloaded fallback */}
        <img
          src={source}
          alt=""
          className="monogram-img"
          decoding="async"
          onError={() => {
            if (instant) setFailed(instant);
            else logoStatusCache.delete(source);
            setLoadedHref(null);
          }}
        />
      </span>
    );
  }

  return (
    <span className={`monogram monogram-letter ${MONOGRAM_SIZES[size]}`} aria-hidden="true">
      {monogramLetter(name)}
    </span>
  );
}
