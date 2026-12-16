// The Oracle Recruiting Cloud site a link names (NS-391 slice 2). Plain code, no request: the link
// is only read.
//
// Every Oracle employer has its own host, `<tenant>.fa.[<region>.]oraclecloud.com`, and serves its
// candidate site under `/hcmUI/CandidateExperience/<locale>/sites/<site>/`. One tenant key per
// employer, as for Workday (ADR-0039 item 3): the platform's own tenant name, never its region or
// site, so the vault and the registry hold one account per employer.

// A DNS label with no leading, trailing or doubled hyphen, so a punycode host (`xn--…`) never
// passes; the region is the data centre's own short name (`us2`, `em3`, `ap1`).
const ORACLE_HOST = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.fa\.(?:[a-z]{2,4}\d{1,3}\.)?oraclecloud\.com$/;

// This public board names this exact Oracle API origin and site. Never derive
// the destination from page content, a URL parameter or an arbitrary vanity host.
const AMEX_HOST = "careers.americanexpress.com";
const AMEX_SITE = "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/";

// The candidate site's own path: a locale, then the site's name (`CX_1`, `CX`). The site part is
// what Oracle's links use, letters, digits and underscores only.
const SITE_PATH =
  /^\/hcmUI\/CandidateExperience\/([A-Za-z]{2}(?:-[A-Za-z]{2})?)\/sites\/([A-Za-z0-9_]{1,40})(?:\/|$)/;

export type OracleTenant = {
  // The vault's and the registry's key (`oracle:acme`).
  tenantKey: string;
  // The candidate site's root on the host the link named: never the job id or a query.
  siteUrl: string;
};

// Whether a lowercased host is an Oracle Recruiting Cloud tenant's own (NS-391 slice 3d): the
// same rule as `oracleTenantOf`, for code that holds only the host (the gateway's switches).
export function isOracleHost(host: string): boolean {
  const tenant = ORACLE_HOST.exec(host);
  return tenant !== null && (tenant[1]?.length ?? 0) <= 63;
}

// Reserve branded boards too, so an unrecognized page can't start a separate
// generic sign-up or bypass Oracle's individual approval.
export function isOracleCareersHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.+$/, "");
  return isOracleHost(name) || name === AMEX_HOST;
}

function secureUrl(link: string): URL | null {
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
  return url;
}

export function oracleTenantOf(link: string): OracleTenant | null {
  const url = secureUrl(link);
  return url && tenantOf(url);
}

function tenantOf(url: URL): OracleTenant | null {
  // URL lowercases the host; trailing dots name the same host (termsFor reads them the same way).
  const host = url.hostname.replace(/\.+$/, "");
  const tenant = ORACLE_HOST.exec(host);
  if (!tenant || (tenant[1]?.length ?? 0) > 63) return null;
  const site = SITE_PATH.exec(url.pathname);
  if (!site) return null;
  return {
    tenantKey: `oracle:${tenant[1]}`,
    siteUrl: `https://${host}/hcmUI/CandidateExperience/${site[1]}/sites/${site[2]}/`,
  };
}

// Only the posting or its initial application screen can start a run. Rebuild
// the posting URL without tracking, redirects, saved sessions or later steps.
export function oraclePostingUrl(link: string): string | null {
  const url = secureUrl(link);
  if (!url) return null;
  if (url.hostname === AMEX_HOST) {
    const id = /^\/en\/sites\/CX_1\/job\/(\d{1,20})\/?$/.exec(url.pathname)?.[1];
    return id ? `${AMEX_SITE}job/${id}` : null;
  }
  const tenant = tenantOf(url);
  if (!tenant) return null;
  const root = new URL(tenant.siteUrl).pathname;
  const job = /^job\/([A-Za-z0-9_-]{1,100})(?:\/apply(?:\/email)?)?\/?$/.exec(
    url.pathname.slice(root.length),
  );
  return job ? `${tenant.siteUrl}job/${job[1]}` : null;
}
