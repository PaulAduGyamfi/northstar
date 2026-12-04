import { z } from "zod";

// Settings → Fresh-job alerts (NS-199 slice 3, SRC-015/017; reworded in NS-303): the fresh-job
// alert settings as the API answers them, in words, and the request bodies the page sends. The API
// checks every value with the same function as `jobs alerts set`; the checks here only keep an
// obviously bad value from being sent.

// The setting words: a copy of ALERT_FIELD_WORDS in packages/sources (the web app holds no server
// package).
export const ALERT_FIELDS = ["quiet", "zone", "tier1"] as const;
export type AlertField = (typeof ALERT_FIELDS)[number];

const Source = z.enum(["stored", "default"]);
export const AlertSettingsBody = z.object({
  quiet: z.string(),
  timeZone: z.string(),
  tier1InQuietHours: z.boolean(),
  sources: z.object({ quiet: Source, timeZone: Source, tier1: Source }),
  unknownStoredZone: z.boolean(),
});
export type AlertSettings = z.infer<typeof AlertSettingsBody>;

export type SettingRow = { field: AlertField; label: string; value: string; source: string };

// Where a value comes from, in everyday words (NS-303): Paul's own choice, or the setting
// Northstar started with (the `ALERT_*` default).
const from = (s: "stored" | "default") =>
  s === "stored" ? "You chose this." : "Northstar's starting setting.";

// The time zone as a place to pick (NS-328 slice 4h, Paul's answer on #656, 2026-12-03), never a
// code to type. A fixed list, so the server's page and the browser show the same choices; the API
// still checks the zone it gets with `jobs alerts set`'s own check.
export const ZONE_PLACES: Readonly<Record<string, string>> = {
  "America/New_York": "New York, United States",
  "America/Chicago": "Chicago, United States",
  "America/Denver": "Denver, United States",
  "America/Phoenix": "Phoenix, United States",
  "America/Los_Angeles": "Los Angeles, United States",
  "America/Anchorage": "Anchorage, United States",
  "Pacific/Honolulu": "Honolulu, United States",
  "America/Toronto": "Toronto, Canada",
  "America/Vancouver": "Vancouver, Canada",
  "America/Halifax": "Halifax, Canada",
  "America/St_Johns": "St. John's, Canada",
  "America/Mexico_City": "Mexico City, Mexico",
  "America/Bogota": "Bogotá, Colombia",
  "America/Lima": "Lima, Peru",
  "America/Sao_Paulo": "São Paulo, Brazil",
  "America/Argentina/Buenos_Aires": "Buenos Aires, Argentina",
  "America/Santiago": "Santiago, Chile",
  "Europe/London": "London, United Kingdom",
  "Europe/Dublin": "Dublin, Ireland",
  "Europe/Lisbon": "Lisbon, Portugal",
  "Europe/Madrid": "Madrid, Spain",
  "Europe/Paris": "Paris, France",
  "Europe/Amsterdam": "Amsterdam, Netherlands",
  "Europe/Berlin": "Berlin, Germany",
  "Europe/Stockholm": "Stockholm, Sweden",
  "Europe/Warsaw": "Warsaw, Poland",
  "Europe/Athens": "Athens, Greece",
  "Europe/Istanbul": "Istanbul, Türkiye",
  "Africa/Lagos": "Lagos, Nigeria",
  "Africa/Accra": "Accra, Ghana",
  "Africa/Cairo": "Cairo, Egypt",
  "Africa/Nairobi": "Nairobi, Kenya",
  "Africa/Johannesburg": "Johannesburg, South Africa",
  "Asia/Dubai": "Dubai, United Arab Emirates",
  "Asia/Tehran": "Tehran, Iran",
  "Asia/Karachi": "Karachi, Pakistan",
  "Asia/Kolkata": "India",
  "Asia/Kathmandu": "Kathmandu, Nepal",
  "Asia/Dhaka": "Dhaka, Bangladesh",
  "Asia/Singapore": "Singapore",
  "Asia/Shanghai": "China",
  "Asia/Hong_Kong": "Hong Kong",
  "Asia/Manila": "Manila, Philippines",
  "Asia/Jakarta": "Jakarta, Indonesia",
  "Asia/Seoul": "Seoul, South Korea",
  "Asia/Tokyo": "Tokyo, Japan",
  "Australia/Perth": "Perth, Australia",
  "Australia/Adelaide": "Adelaide, Australia",
  "Australia/Brisbane": "Brisbane, Australia",
  "Australia/Sydney": "Sydney, Australia",
  "Pacific/Auckland": "Auckland, New Zealand",
  UTC: "UTC",
};

// A zone as its place: the list's words, else the zone's own city ("America/Detroit" reads
// "Detroit"), so a zone stored before this list, or set with `jobs alerts`, still reads as a place.
// Zone names are read without regard to case, as the zone check itself does: a zone set with the
// command can be stored as "america/chicago" or "etc/gmt+5" (review of slice 4h).
const PLACE_BY_LOWER = new Map(
  Object.entries(ZONE_PLACES).map(([zone, place]) => [zone.toLowerCase(), place]),
);

export function zoneWords(zone: string): string {
  const listed = PLACE_BY_LOWER.get(zone.toLowerCase());
  if (listed !== undefined) return listed;
  // Other names for UTC read as UTC.
  if (/^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu|Greenwich)(0|[+-]0)?$/i.test(zone)) return "UTC";
  // "Etc/GMT+5" means five hours behind UTC: its sign is the reverse of what people expect.
  const offset = /^Etc\/GMT([+-])(\d{1,2})$/i.exec(zone);
  if (offset) return `UTC${offset[1] === "+" ? "−" : "+"}${offset[2]}`;
  const city = (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");
  // A name stored all in small letters gets its capitals back ("america/detroit" reads "Detroit").
  if (city !== city.toLowerCase()) return city;
  return city.replace(
    /(^|\s)(\p{Ll})/gu,
    (_, gap: string, letter: string) => gap + letter.toUpperCase(),
  );
}

// The picker's choices, by place name, with the current zone kept even when it isn't on the list
// (so opening the page never changes it by itself).
export function zoneChoices(current: string): { zone: string; label: string }[] {
  const zones = Object.hasOwn(ZONE_PLACES, current)
    ? Object.keys(ZONE_PLACES)
    : [current, ...Object.keys(ZONE_PLACES)];
  const listedLabels = new Set(Object.values(ZONE_PLACES));
  return (
    zones
      .map((zone) => {
        const label = zoneWords(zone);
        // A stored zone that reads like a listed place is marked, so no two choices look the same.
        const mine =
          zone === current && !Object.hasOwn(ZONE_PLACES, zone) && listedLabels.has(label);
        return { zone, label: mine ? `${label} (your setting)` : label };
      })
      // A plain comparison, so the server and the browser always order the list the same way.
      .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  );
}

// "22:00" as "10 PM", "07:30" as "7:30 AM": a clock time as people say it.
export function clockWords(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`} ${h < 12 ? "AM" : "PM"}`;
}

// Each setting in words, with where it comes from (UX-020: never colour alone).
export function alertRows(s: AlertSettings): SettingRow[] {
  const [start = "", end = ""] = s.quiet.split("-");
  return [
    {
      field: "quiet",
      label: "Quiet hours",
      value: s.quiet === "off" ? "Off" : `${clockWords(start)} to ${clockWords(end)}`,
      source: from(s.sources.quiet),
    },
    {
      field: "zone",
      label: "Your time zone",
      value: zoneWords(s.timeZone),
      source: s.unknownStoredZone
        ? "Northstar's starting setting: the time zone you chose isn't one this computer knows."
        : from(s.sources.timeZone),
    },
    {
      field: "tier1",
      label: "Companies you care most about can still alert you in quiet hours",
      value: s.tier1InQuietHours ? "Yes" : "No",
      source: from(s.sources.tier1),
    },
  ];
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// Quiet hours from the form: off, or two different HH:MM times. Null when they can't be sent.
export function quietValue(off: boolean, start: string, end: string): string | null {
  if (off) return "off";
  return HHMM.test(start) && HHMM.test(end) && start !== end ? `${start}-${end}` : null;
}

// The POST body for one setting: a value, or null to put it back to its default.
export const changeBody = (field: AlertField, value: string | null) =>
  JSON.stringify({ field, value });

// What the page says after a save, from the API's status and `saved` flag.
export function saveWords(status: number, saved: boolean | null): string {
  if (status === 200) return saved ? "Saved." : "Nothing changed.";
  if (status === 400) return "Not saved: check the value and try again.";
  if (status === 401) return "Not saved: sign in again.";
  return "Not saved. Try again in a moment.";
}
