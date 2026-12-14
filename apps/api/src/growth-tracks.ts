import type {
  GrowthSettingsInput,
  GrowthTrackInput,
  GrowthTrackView,
  StoredPlan,
} from "@northstar/db";
import {
  DEFAULT_PLAN_SETTINGS,
  parsePlanSettings,
  planWeek,
  TRACK_STATUSES,
  TRACK_TYPES,
  weekStartOf,
} from "@northstar/domain";
import {
  formatGrowthTracks,
  parseGrowthTracks,
  type TrackLine,
  trackAtLine,
  unwritableTrack,
} from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { plannerTracks } from "./growth.js";
import { errorClassOf } from "./prefill.js";

// Building growth tracks in the app (NS-324 slice 1, GRW-001…004), behind Paul's session. What
// `profile growth tracks set`, `growth settings set` and `growth plan` do from the terminal, with
// the commands' own checks: the list is written in the tracks file's format and read back by
// `parseGrowthTracks`, so the app can never store what the command would refuse. Track text is
// Paul's own: it never goes into an error, span or event (the write path keeps to counts).

export type GrowthTrackPorts = {
  now: () => Date;
  tracks: () => Promise<{ version: number; tracks: GrowthTrackView[] } | null>;
  // Every key any earlier track, touch or check-in used, so a new track never inherits one's time.
  usedKeys: () => Promise<string[]>;
  setTracks: (
    tracks: GrowthTrackInput[],
  ) => Promise<{ status: "set" | "unchanged"; version: number; tracks: number }>;
  settings: () => Promise<GrowthSettingsInput | null>;
  setSettings: (settings: GrowthSettingsInput) => Promise<void>;
  savePlan: (input: {
    weekStart: string;
    trackSetVersion: number;
    plan: Record<string, unknown>;
    counts: { focus: number; maintenance: number; atRisk: number };
  }) => Promise<StoredPlan>;
  refreshCareerDna?: () => Promise<boolean>;
};

// The file's limit, checked here too so a list can't be huge before the parser sees it.
const MAX_TRACKS = 50;
const KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;
// The tracks file's own limits (packages/profile, growth-file.ts), so the body limit below can be
// sized from them. The parser checks them again after trimming.
const Name = z.string().max(120);
const Step = z.string().max(200);
const Detail = z.string().max(300);
const MAX_MILESTONES = 20;
// The largest list the schema allows: 50 tracks of a name, a next step, a goal and a done-when,
// and 20 milestones with a day, about 5,000 characters each. Three bytes a character (UTF-8 for
// any script) and room for the JSON around them make about 800 KB; 1 MiB keeps headroom, so a
// list `profile growth tracks set` stored always loads and saves (NS-324 review).
const TRACKS_MAX_BODY = 1024 * 1024;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Milestone = z.object({ title: Step, doneOn: Day.nullable() });

const Track = z.object({
  // Null for a track added on the page: it gets a key from its name.
  key: z.string().regex(KEY).nullable(),
  name: Name,
  type: z.enum(TRACK_TYPES),
  status: z.enum(TRACK_STATUSES),
  priority: z.number().int(),
  target: Day.nullable(),
  untouchedDays: z.number().int(),
  next: z.object({ title: Step, minutes: z.number().int() }).nullable(),
  goal: Detail.nullable(),
  doneWhen: Detail.nullable(),
  milestones: z.array(Milestone).max(MAX_MILESTONES),
});
type Track = z.infer<typeof Track>;

const Settings = z.object({
  weeklyMinutes: z.number().int(),
  wipLimit: z.number().int(),
  blockMinutes: z.number().int(),
  maintenanceMinutes: z.number().int(),
  minFocusSessions: z.number().int(),
});

const View = z.object({
  tracks: z.array(Track.extend({ key: z.string() })),
  settings: Settings,
  // False: no settings saved yet, so these are Northstar's starting ones.
  settingsStored: z.boolean(),
});

// A new track's key from its name: lowercase letters and digits joined by dashes, at most 40
// characters, made unique among the keys already used (`-2`, `-3`…). A name with no such
// characters (all other scripts) becomes `track`.
export function newTrackKey(name: string, used: ReadonlySet<string>): string {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 34)
      .replace(/-+$/, "") || "track";
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const key = `${base}-${n}`;
    if (!used.has(key)) return key;
  }
}

// The page's list with every track keyed: kept keys as they are, new ones from their names and
// unlike any key used before (`everUsed`), so a new track starts with no logged time.
function keyed(tracks: Track[], everUsed: readonly string[]): TrackLine[] {
  const used = new Set([...everUsed, ...tracks.flatMap((t) => (t.key === null ? [] : [t.key]))]);
  return tracks.map((t) => {
    const key = t.key ?? newTrackKey(t.name, used);
    used.add(key);
    return {
      key,
      name: t.name,
      type: t.type,
      status: t.status,
      priority: t.priority,
      target: t.target,
      untouchedDays: t.untouchedDays,
      next: t.next,
      ...(t.goal !== null ? { goal: t.goal } : {}),
      ...(t.doneWhen !== null ? { doneWhen: t.doneWhen } : {}),
      ...(t.milestones.length > 0 ? { milestones: t.milestones } : {}),
    };
  });
}

// The page's list checked the command's way: the parser's tracks, or the place (1-based) of the
// first track it refuses. Never the parser's words, which can repeat Paul's.
export function checkTracks(
  tracks: Track[],
  everUsed: readonly string[] = [],
): { ok: true; value: TrackLine[] } | { ok: false; track: number } {
  const lines = keyed(tracks, everUsed);
  const unwritable = lines.findIndex(unwritableTrack);
  if (unwritable >= 0) return { ok: false, track: unwritable + 1 };
  const { text, firstLines } = formatGrowthTracks(lines);
  const parsed = parseGrowthTracks(text);
  if (!parsed.ok) {
    const first = Math.min(...parsed.error.map((p) => trackAtLine(firstLines, p.line)));
    return { ok: false, track: first + 1 };
  }
  return { ok: true, value: parsed.value };
}

// A suggestion's track: priority 3, the middle of the file's 1–5, and the file's own default of
// 7 days before an untouched track counts as at risk. Paul changes either on Grow.
const NEW_TRACK_PRIORITY = 3;
const DEFAULT_UNTOUCHED_DAYS = 7;

// Two names for the same track: case and spacing aside, so a second click adds nothing.
function sameName(a: string, b: string): boolean {
  const plain = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return plain(a) === plain(b);
}

function viewOf(t: GrowthTrackView): z.infer<typeof View>["tracks"][number] {
  return {
    key: t.key,
    name: t.name,
    type: t.type,
    status: t.status,
    priority: t.priority,
    target: t.target,
    untouchedDays: t.untouchedDays,
    next: t.next,
    goal: t.goal ?? null,
    doneWhen: t.doneWhen ?? null,
    milestones: t.milestones ?? [],
  };
}

export function growthTrackEndpoints(ports: GrowthTrackPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/growth/tracks",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async (_input, { span }) => {
      try {
        const [current, stored] = await Promise.all([ports.tracks(), ports.settings()]);
        return {
          ok: true,
          body: {
            tracks: (current?.tracks ?? []).map(viewOf),
            settings: stored ?? DEFAULT_PLAN_SETTINGS,
            settingsStored: stored !== null,
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/growth/tracks",
    auth: "session",
    maxBodyBytes: TRACKS_MAX_BODY,
    input: z.object({ tracks: z.array(Track).max(MAX_TRACKS) }),
    output: z.object({ status: z.enum(["set", "unchanged"]), tracks: z.number() }),
    handler: async ({ tracks }, { span }) => {
      let everUsed: string[];
      try {
        everUsed = await ports.usedKeys();
      } catch (error) {
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
      const checked = checkTracks(tracks, everUsed);
      if (!checked.ok) return { ok: false, status: 400, error: `invalid_track:${checked.track}` };
      try {
        const r = await ports.setTracks(checked.value);
        if (r.status === "set" && ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return { ok: true, body: { status: r.status, tracks: r.tracks } };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  // One track from a Career DNA "What to build next" suggestion (NS-130 slice 14, DNA-006), on
  // Paul's click only: added to the end of his list as a planned (backlogged) track and stored
  // through the same check and port as the whole list, so it holds what the command would accept.
  // A track with the same name already there stores nothing. The answer never repeats the name.
  const add = endpoint({
    method: "POST",
    path: "/growth/tracks/add",
    auth: "session",
    input: z.object({ name: Name.min(1), type: z.enum(TRACK_TYPES) }),
    output: z.object({ status: z.enum(["added", "already"]) }),
    handler: async ({ name, type }, { span }) => {
      let current: GrowthTrackView[];
      let everUsed: string[];
      try {
        const [stored, used] = await Promise.all([ports.tracks(), ports.usedKeys()]);
        current = stored?.tracks ?? [];
        everUsed = used;
      } catch (error) {
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (current.some((t) => sameName(t.name, name))) {
        return { ok: true, body: { status: "already" } };
      }
      if (current.length >= MAX_TRACKS) return { ok: false, status: 400, error: "too_many" };
      const tracks: Track[] = [
        ...current.map(viewOf),
        {
          key: null,
          name,
          type,
          status: "backlogged",
          priority: NEW_TRACK_PRIORITY,
          target: null,
          untouchedDays: DEFAULT_UNTOUCHED_DAYS,
          next: null,
          goal: null,
          doneWhen: null,
          milestones: [],
        },
      ];
      const checked = checkTracks(tracks, everUsed);
      if (!checked.ok) return { ok: false, status: 400, error: "invalid_track" };
      try {
        await ports.setTracks(checked.value);
        return { ok: true, body: { status: "added" } };
      } catch (error) {
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const settings = endpoint({
    method: "POST",
    path: "/growth/settings",
    auth: "session",
    input: Settings,
    output: z.object({ status: z.literal("saved") }),
    handler: async (input, { span }) => {
      // The command's own check (`growth settings set`): every field in its range.
      const parsed = parsePlanSettings(input);
      if (!parsed.ok) {
        return { ok: false, status: 400, error: `invalid:${parsed.error.fields.join(",")}` };
      }
      try {
        await ports.setSettings(parsed.value);
        return { ok: true, body: { status: "saved" as const } };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const plan = endpoint({
    method: "POST",
    path: "/growth/plan",
    auth: "session",
    input: z.object({}),
    output: z.object({ status: z.enum(["planned", "already"]), weekStart: z.string() }),
    handler: async (_input, { span }) => {
      try {
        // As `profile growth plan` does: planWeek over the current tracks and settings, stored once
        // a week (a second plan for the same week keeps the first).
        const current = await ports.tracks();
        if (current === null || current.tracks.length === 0) {
          return { ok: false, status: 409, error: "no_tracks" };
        }
        const now = ports.now();
        const computed = planWeek(
          plannerTracks(current.tracks),
          (await ports.settings()) ?? DEFAULT_PLAN_SETTINGS,
          now,
        );
        const stored = await ports.savePlan({
          weekStart: weekStartOf(now),
          trackSetVersion: current.version,
          plan: computed as unknown as Record<string, unknown>,
          counts: {
            focus: computed.focus.length,
            maintenance: computed.maintenance.length,
            atRisk: computed.atRisk.length,
          },
        });
        return {
          ok: true,
          body: {
            status: stored.status === "planned" ? ("planned" as const) : ("already" as const),
            weekStart: stored.weekStart,
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("growth.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, save, add, settings, plan];
}
