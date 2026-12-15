// The employer site a link Paul pastes belongs to, for his "I already have an account here" mark
// (NS-322 slice 5, ADR-0039 item 3). Plain code, no request: the link is only read.
//
// One tenant key per employer (ADR-0039 item 3): the platform's own tenant name, never its
// data-centre number or site path, so `acme.wd1…/External` and `acme.wd5…/Careers` are both
// `workday:acme`. Workday is the one platform with account walls Northstar knows today; any other
// link is not an account site (null).

// <tenant>.wd<N>.myworkdayjobs.com: stricter than packages/sources' board reader
// (`boards/detect.ts`), with no leading, trailing or doubled hyphen, so a punycode host never passes.
const WORKDAY_HOST = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.wd\d{1,3}\.myworkdayjobs\.com$/;

export type AccountTenant = {
  // The vault's and the registry's key (`workday:acme`).
  tenantKey: string;
  // The site's root on the host the link named: never its path or query, which may carry ids.
  tenantUrl: string;
};

export function accountTenantOf(link: string): AccountTenant | null {
  if (link.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  // https on the default port, with no user name or password in it.
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return null;
  }
  // URL lowercases the host; a trailing dot names the same host.
  const host = url.hostname.replace(/\.$/, "");
  const workday = WORKDAY_HOST.exec(host);
  if (!workday || (workday[1]?.length ?? 0) > 63) return null;
  return { tenantKey: `workday:${workday[1]}`, tenantUrl: `https://${host}/` };
}

// Only an individual job can start a Workday account flow. Drop tracking
// parameters and keep the approved career site and requisition together.
export function workdayApplication(link: string): string | null {
  if (!accountTenantOf(link)) return null;
  const url = new URL(link);
  const path = url.pathname.replace(/\/$/, "").replace(/\/apply(?:\/applyManually)?$/, "");
  if (
    !/^\/(?:[a-z]{2}-[A-Z]{2}\/)?[\w.-]+\/job\/(?:[\w.%,()+-]+\/)?[\w.%,()+-]+_[\w-]+$/.test(
      path,
    ) ||
    /%(?:2f|5c|25|00)/i.test(path)
  )
    return null;
  return `${url.origin + path}/apply`;
}

export function sameWorkdayJob(approved: string, current: string): boolean {
  const canonical = (url: string) =>
    workdayApplication(url)?.replace(/\.com\/[a-z]{2}-[A-Z]{2}\//, ".com/");
  const target = canonical(approved);
  return target !== undefined && target === canonical(current);
}
