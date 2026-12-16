import { genericHost, hostedAdapter } from "./generic-package.js";
import type { PreparableSource } from "./preparable.js";

// These hosts serve many employers. The Gate, browser and handoff must agree on the
// *posting* as well as the host. Never accept a bare board, arbitrary path or guessed id.
const ORG = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hostedFormHost(host: string): boolean {
  return hostedAdapter(host) !== null;
}

function hostedSource(s: PreparableSource): string | null {
  const host = genericHost(s.url);
  if (!host || !s.postingId || host.endsWith(".") || !hostedFormHost(host)) return null;
  const path = new URL(s.url).pathname.replace(/\/$/, "").split("/");
  const org = path[1];
  if (!org || !ORG.test(org)) return null;
  if (hostedAdapter(host) === "lever" && s.ats === "lever") {
    const id = path[2];
    if (
      !id ||
      !UUID.test(id) ||
      id.toLowerCase() !== s.postingId ||
      !(path.length === 3 || (path.length === 4 && path[3] === "apply"))
    )
      return null;
    return `https://${host}/${org}/${s.postingId}/apply`;
  }
  if (hostedAdapter(host) === "workable" && s.ats === "workable") {
    const code = path[3];
    if (
      path[2] !== "j" ||
      !code ||
      !/^[a-z0-9]{1,40}$/i.test(code) ||
      `${org.toLowerCase()}/${code}` !== s.postingId ||
      !(path.length === 4 || (path.length === 5 && path[4] === "apply"))
    )
      return null;
    return `https://${host}/${org}/j/${code}/apply/`;
  }
  return null;
}

export function hostedApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  const urls = new Set(sources.filter((s) => s.ats !== null).map(hostedSource));
  if (urls.size !== 1) return null;
  return [...urls][0] ?? null;
}

// Revalidate a stored target even on paths that only receive the package, without its sources.
export function hostedPostingPath(applyUrl: string): string | null {
  const host = genericHost(applyUrl);
  if (!host || !hostedFormHost(host)) return null;
  const [, org, id, code] = new URL(applyUrl).pathname.split("/");
  if (!org || !id) return null;
  const source =
    hostedAdapter(host) === "workable"
      ? { ats: "workable", url: applyUrl, postingId: `${org.toLowerCase()}/${code}` }
      : { ats: "lever", url: applyUrl, postingId: id.toLowerCase() };
  const canonical = hostedSource(source);
  if (!canonical || canonical.replace(/\/$/, "") !== applyUrl.replace(/\/$/, "")) return null;
  return new URL(canonical).pathname.replace(/\/apply\/?$/, "");
}

// A shared site's acknowledgment must be scoped to this job. The gateway
// separately requires a new, visible receipt with no application form left.
export function hostedReceiptPath(applyUrl: string, url: string): boolean {
  const stem = hostedPostingPath(applyUrl);
  if (!stem || genericHost(applyUrl) !== genericHost(url)) return false;
  const { pathname, search, hash } = new URL(url);
  if (search || hash) return false;
  return (
    pathname.startsWith(`${stem}/`) &&
    /^\/(?:apply\/)?(?:thanks|thank-you|success|confirmation)\/?$/.test(pathname.slice(stem.length))
  );
}

// Only the exact application route may receive data. An unrelated destination on a
// shared host is not the same form even when its field list happens to be identical.
export function hostedFormMatches(applyUrl: string, url: string): boolean {
  const host = genericHost(applyUrl);
  if (!host) return false;
  if (!hostedFormHost(host)) return true;
  if (!hostedPostingPath(applyUrl) || genericHost(url) !== host) return false;
  const target = new URL(url);
  return (
    target.pathname.replace(/\/$/, "") === new URL(applyUrl).pathname.replace(/\/$/, "") &&
    !target.search &&
    !target.hash
  );
}
