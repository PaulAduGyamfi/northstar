import type { StoredFeatures } from "@northstar/db";
import { effectiveFeature, MAX_PREP_BUFFER_MINUTES, PREP_BUFFER_MINUTES } from "@northstar/domain";

// The funnel commands' own settings, read in one place (AGENTS.md: app code never reads
// process.env directly; bin.ts passes it here). Today only the recruiter-extract switch.

export type FunnelConfig = {
  // NS-238 item 1 slice 2: whether `funnel inbox` reads recruiter emails with the
  // recruiter-extract route to grade them. On by default since NS-398 (Paul on #842).
  recruiterExtract: boolean;
};

export class FunnelConfigError extends Error {
  override name = "FunnelConfigError";
}

// `on` or `off` (these loaders read unset as off; `inboxSteps` below passes unset on to the
// catalog's default, on since NS-398). Anything else is refused, naming the setting and never echoing
// its value.
export function loadFunnelConfig(env: Readonly<Record<string, string | undefined>>): FunnelConfig {
  const raw = env.RECRUITER_EXTRACT;
  if (raw === undefined || raw === "" || raw === "off") return { recruiterExtract: false };
  if (raw === "on") return { recruiterExtract: true };
  throw new FunnelConfigError("RECRUITER_EXTRACT must be on or off");
}

// NS-238 item 2's caller: whether `funnel inbox` files a reply draft for each graded recruiter
// email (REC-002). Its own switch, so grading can run without filing anything; on by default since NS-398
// (through `inboxSteps`). Same rule as RECRUITER_EXTRACT: `on` or `off`, unset is off for this
// loader, anything else refused naming the setting only.
export function loadRecruiterReplies(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env.RECRUITER_REPLIES;
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new FunnelConfigError("RECRUITER_REPLIES must be on or off");
}

// Follow-up nudges in `funnel inbox` (NS-281 slice 2): on by default since NS-398.
export function loadFollowUpNudges(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env.FOLLOW_UP_NUDGES;
  if (raw === undefined || raw === "" || raw === "off") return false;
  if (raw === "on") return true;
  throw new FunnelConfigError("FOLLOW_UP_NUDGES must be on or off");
}

// A file value as the catalog reads it: unset or empty is nothing set.
const fileText = (raw: string | undefined): string | undefined =>
  raw === undefined || raw === "" ? undefined : raw;

// The three `funnel inbox` steps in effect for one run (NS-319 slice 4, ADR-0035): Paul's stored
// setting from Settings → "What Northstar does for you" wins, else the settings file's starting
// value, else the catalog's default (on since NS-398). The loaders above only check the file
// now: a bad file value still stops the run first, naming the setting; a stored value is one the
// API checked.

export type InboxSteps = {
  recruiterExtract: boolean;
  recruiterReplies: boolean;
  followUpNudges: boolean;
};

export function inboxSteps(
  env: Readonly<Record<string, string | undefined>>,
  stored: StoredFeatures,
): InboxSteps {
  // Each file value is checked first, so a bad one is still refused by name.
  loadFunnelConfig(env);
  loadRecruiterReplies(env);
  loadFollowUpNudges(env);
  // The file's own text, unset when it names nothing, so the catalog's default (on since NS-398)
  // applies when neither the app nor the file set a step.
  const fromFile = {
    recruiter_extract: fileText(env.RECRUITER_EXTRACT),
    recruiter_replies: fileText(env.RECRUITER_REPLIES),
    follow_up_nudges: fileText(env.FOLLOW_UP_NUDGES),
  };
  const on = (key: keyof typeof fromFile): boolean =>
    effectiveFeature(key, stored[key], fromFile[key]).value === true;
  return {
    recruiterExtract: on("recruiter_extract"),
    recruiterReplies: on("recruiter_replies"),
    followUpNudges: on("follow_up_nudges"),
  };
}

// The steps for one run, with Paul's stored settings read first: a read that fails rejects, so
// the run stops before Gmail is asked anything and no step ever counts as on by error.
export async function loadInboxSteps(
  env: Readonly<Record<string, string | undefined>>,
  read: () => Promise<StoredFeatures>,
): Promise<InboxSteps> {
  return inboxSteps(env, await read());
}

// `funnel prep`'s settings (NS-241 slice 5): where Paul's working day is, for the prep planner.
export type PrepConfig = {
  // An IANA zone: PREP_TIME_ZONE, else the fresh-job alerts' ALERT_TIME_ZONE.
  timeZone: string;
  // Minutes after local midnight, start before end.
  workingHours: { start: number; end: number };
  // Minutes kept clear between a prep block and busy time (NS-359): PREP_BUFFER_MINUTES, 15 by
  // default. Optional so a caller that builds its own config plans with none.
  bufferMinutes?: number;
};

// 9 to 5 unless Paul sets PREP_WORKING_HOURS.
const DEFAULT_WORKING_HOURS = { start: 9 * 60, end: 17 * 60 };
const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/;

// The zone must be one this machine knows: an unknown one throws a RangeError here.
const knownZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const minutes = (h: string, m: string) => Number(h) * 60 + Number(m);

// Read only by `funnel prep`, so a missing zone never stops the other commands. A bad value is
// refused naming the setting, never echoing it (a zone says where Paul lives).
export function loadPrepConfig(env: Readonly<Record<string, string | undefined>>): PrepConfig {
  const own = env.PREP_TIME_ZONE;
  const zone = own !== undefined && own !== "" ? own : env.ALERT_TIME_ZONE;
  const zoneName = own !== undefined && own !== "" ? "PREP_TIME_ZONE" : "ALERT_TIME_ZONE";
  if (zone === undefined || zone === "") {
    throw new FunnelConfigError("PREP_TIME_ZONE (or ALERT_TIME_ZONE) must name your time zone");
  }
  if (!knownZone(zone)) throw new FunnelConfigError(`${zoneName} is not a known IANA time zone`);
  const bufferMinutes = prepBuffer(env.PREP_BUFFER_MINUTES);
  const raw = env.PREP_WORKING_HOURS;
  if (raw === undefined || raw === "") {
    return { timeZone: zone, workingHours: DEFAULT_WORKING_HOURS, bufferMinutes };
  }
  const m = HOURS.exec(raw);
  const start = m ? minutes(m[1] as string, m[2] as string) : 0;
  const end = m ? minutes(m[3] as string, m[4] as string) : 0;
  if (!m || start >= end || end > 24 * 60) {
    throw new FunnelConfigError("PREP_WORKING_HOURS must be HH:MM-HH:MM, start before end");
  }
  return { timeZone: zone, workingHours: { start, end }, bufferMinutes };
}

// Whole minutes from 0 to the planner's limit; unset or empty means PREP_BUFFER_MINUTES.
function prepBuffer(raw: string | undefined): number {
  if (raw === undefined || raw === "") return PREP_BUFFER_MINUTES;
  const n = /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(n >= 0 && n <= MAX_PREP_BUFFER_MINUTES)) {
    throw new FunnelConfigError(
      `PREP_BUFFER_MINUTES must be a whole number of minutes from 0 to ${MAX_PREP_BUFFER_MINUTES}`,
    );
  }
  return n;
}
