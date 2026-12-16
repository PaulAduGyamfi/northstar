// These public career sites redirect the standard Greenhouse board URL back
// to the company website. Only verified host + path pairs identify a board.
// Never trust an arbitrary gh_jid, iframe, redirect destination or board name.
type Job = { board: string; postingId: string };

function parse(raw: string): URL | null {
  if (raw.length > 2000) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function brandedBoard(host: string, path: string): string | null {
  if (/^(?:www\.)?databricks\.com$/.test(host) && /^\/company\/careers(?:\/|$)/i.test(path))
    return "databricks";
  if (host === "www.mongodb.com" && /^\/careers\/jobs(?:\/|$)/i.test(path)) return "mongodb";
  return null;
}

// Reserve only these career paths even when a link has conflicting IDs or
// cannot be parsed as a posting. Never let it become a generic application.
export function isBrandedGreenhouseSource(raw: string): boolean {
  try {
    const url = new URL(raw);
    return brandedBoard(url.hostname.replace(/\.+$/, ""), url.pathname) !== null;
  } catch {
    return false;
  }
}

export function brandedGreenhouseJob(raw: string): Job | null {
  const url = parse(raw);
  if (!url) return null;
  const ids = url.searchParams.getAll("gh_jid");
  if (ids.length > 1) return null;
  const board = brandedBoard(url.hostname, url.pathname);
  let id: string | undefined;
  if (board === "databricks") {
    id = /^\/company\/careers\/open-positions\/job\/?$/.test(url.pathname)
      ? ids[0]
      : /^\/company\/careers\/[a-z0-9-]+\/[a-z0-9-]+-(\d+)\/?$/i.exec(url.pathname)?.[1];
  } else if (board === "mongodb") {
    id = /^\/careers\/jobs\/(\d+)\/?$/.exec(url.pathname)?.[1];
  } else return null;
  if (!id || !/^\d{1,20}$/.test(id) || (ids.length && ids[0] !== id)) return null;
  return { board, postingId: id };
}

// Standard posting stored and hashed in the package. Never hash or submit
// the corporate URL or any tracking/redirect parameters on it.
export function greenhouseBoardUrl(job: Job): string {
  return `https://boards.greenhouse.io/${job.board}/jobs/${job.postingId}`;
}

export function usesGreenhouseEmbed(board: string): boolean {
  return board === "databricks" || board === "mongodb";
}

const BOARD_HOST = /^(?:job-)?boards\.greenhouse\.io$/;

// Even a legacy row with no ATS tag can name another board's application.
export function isGreenhouseBoardSource(raw: string): boolean {
  try {
    return BOARD_HOST.test(new URL(raw).hostname.replace(/\.+$/, ""));
  } catch {
    return false;
  }
}

export function embeddedGreenhouseJob(raw: string): Job | null {
  const url = parse(raw);
  if (!url || !BOARD_HOST.test(url.hostname)) return null;
  const match = /^\/([a-z0-9_-]+)\/jobs\/(\d{1,20})\/?$/.exec(url.pathname);
  return match?.[1] && usesGreenhouseEmbed(match[1]) && match[2]
    ? { board: match[1], postingId: match[2] }
    : null;
}
