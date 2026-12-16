// SRC-002, SRC-006. Interpret a captured or pasted application link. This
// checks the shape of a destination, never its ownership or permission to fetch.
// Keep the standalone extension copy identical (employer-url.test.ts).
export function employerJobUrl(raw: string): string | null {
  function parse(value: string) {
    if (
      !/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) ||
      /[\s\\\p{Cc}\p{Cf}]|%(?![\da-f]{2})/iu.test(value)
    )
      return null;
    const url = URL.parse(value);
    return url && !url.username && !url.password && !url.port ? url : null;
  }
  if (raw.length > 8192) return null;
  let url = parse(raw.replaceAll("&amp;", "&"));
  if (!url) return null;

  // Decode just the destination once. All other fields belong to LinkedIn.
  if (/^\/safety\/go\/?$/i.test(url.pathname)) {
    if (url.hostname !== "www.linkedin.com" && url.hostname !== "linkedin.com") return null;
    const keys = [...url.searchParams.keys()].filter((key) => key.toLowerCase() === "url");
    if (keys.length !== 1 || keys[0] !== "url") return null;
    url = parse(url.searchParams.get("url") ?? "");
    if (!url) return null;
  }

  // Require a public-looking DNS name. This also excludes IP literals,
  // including alternate IPv4 spellings normalized by the URL parser.
  const name = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const blocked = /(?:^|\.)(?:linkedin\.com|lnkd\.in|localhost|local|internal|lan|home\.arpa)$/;
  if (
    !name.test(url.hostname) ||
    blocked.test(url.hostname) ||
    /^\/safety\/go\/?$/i.test(url.pathname)
  )
    return null;
  const tracking = /^(?:utm_.*|trk|trkinfo|trackingid|urlhash|mt|issdui|gclid|fbclid|mc_eid)$/i;
  for (const [key, value] of [...url.searchParams]) {
    if (tracking.test(key)) url.searchParams.delete(key);
    else if (/^(?:https?:)?\/\//i.test(value.trim())) return null;
  }
  // A client-routed careers site can put the entire job ID in its hash.
  if (!/^#!?\/(?!\/)/.test(url.hash)) url.hash = "";
  return url.href.length <= 2048 ? url.href : null;
}
