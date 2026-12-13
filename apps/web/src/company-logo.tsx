"use client";

import { useEffect, useState } from "react";

// Company logo mark with automatic fallback to the company's monogram letter.
// Loads logos through Northstar's own `/api/company-logo` proxy (never third-party hosts directly)
// and caches hits/misses per session so repeated rows and tab switches stay instant.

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
      logoStatusCache.set(href, outcome);
      resolve(outcome);
    };
    img.onerror = () => {
      logoStatusCache.set(href, "miss");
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
  const href = companyLogoHref(name);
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
    if (cached === "miss") {
      setLoadedHref(null);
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

  if (loadedHref !== null && loadedHref === href) {
    return (
      <span
        className={`monogram monogram-logo ${MONOGRAM_SIZES[size]}`}
        data-size={size}
        aria-hidden="true"
      >
        {/* biome-ignore lint/performance/noImgElement: session-authenticated API logo proxy with preloaded fallback */}
        <img
          src={loadedHref}
          alt=""
          className="monogram-img"
          decoding="async"
          onError={() => {
            logoStatusCache.set(loadedHref, "miss");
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
