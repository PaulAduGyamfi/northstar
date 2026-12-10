import { decodeEntities, htmlToText } from "../extraction.js";

// Rules for untrusted text from permissive feeds (NS-282): an HN comment, an RSS item. Anyone can
// write it, so it is cleaned before it is stored, and a name is only taken where it is plain.

// Bounds on what one item can put in a job: a stored field never grows past these.
export const MAX_FIELD = 200;
export const MAX_DESCRIPTION = 20_000;

// Control, formatting and blank-looking characters (bidi overrides, zero-width joiners, Hangul
// fillers, the braille blank, variation selectors): they would let an item reorder or hide text
// where its company or title is shown. Newlines and tabs stay.
const INVISIBLE =
  /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]|\u034F|[\uFE00-\uFE0F]/gu;

export const stripInvisible = (text: string) => text.replace(INVISIBLE, "");

// HTML (or text with entities) to plain, cleaned text: its HTML entities decoded, tags dropped,
// invisible characters stripped after that decode.
export const cleanHtml = (html: string) => stripInvisible(htmlToText(html));

// A one-line text field (a title): HTML entities decoded, any tags dropped, invisible characters
// stripped after that decode, whitespace folded.
export const cleanLine = (text: string) =>
  stripInvisible(decodeEntities(stripLineTags(text)))
    .replace(/\s+/g, " ")
    .trim();

// Each tag (a "<" up to its first ">") becomes a space, in one forward pass (NS-290). It gives
// exactly what `text.replace(/<[^>]*>/g, " ")` gave, but that regex rescanned to the end of the
// text for every "<" with no ">" after it, so a title of lone "<" took time that grew with its
// length squared. Here the first search that finds no ">" ends the pass: nothing after it is a tag.
function stripLineTags(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    // The tag's end: the first ">" after its "<" ("<>" counts, as the regex matched it).
    const gt = text.indexOf(">", lt + 1);
    // No ">" left: this "<" and the rest stay text.
    if (gt < 0) break;
    out.push(text.slice(i, lt), " ");
    i = gt + 1;
  }
  out.push(text.slice(i));
  return out.join("");
}

// Words that name a role, so the field holding one is the title.
export const ROLE =
  /\b(engineer|engineering|developer|programmer|designer|scientist|architect|manager|lead|director|analyst|researcher|sre|devops|founding|intern|head of|vp|cto|recruiter|product|marketer|writer|specialist|administrator|technician|consultant)s?\b/i;

// A field fit to store as a name or place: short, and not a link or address.
export const usable = (s: string) => s.length <= MAX_FIELD && !/(https?:\/\/|www\.|@)/i.test(s);

// A spaced hyphen, en dash or em dash between two fields (NS-363).
export const DASH = / [-\u2013\u2014] /;

// Words of a sentence about hiring ("We are hiring", "Who is hiring", "Location: Berlin"), never
// a company's name (NS-363). A real name holding one ("Looking Glass") stays a draft, the safe side.
export const HIRING_TALK = /\b(hiring|who|we|now|currently|looking)\b|:/i;

// "Company is hiring [a|an] Role", and since NS-410 "is looking for" and "seeks". "Acme is hiring"
// alone names no role. The company comes first, so it is cut at the first such phrase.
// Groups: 1 the company, 2 the phrase, 3 the role.
export const HIRING = /^(.+?) (is hiring|is looking for|seeks) (?:an? )?(.+)$/i;

// "Role at Company" or, in a feed's title, "Role @ Company" (NS-410): cut at the last one, so a
// role holding the word ("Engineer at large") keeps it. Null when the phrase isn't there.
export function splitAt(
  s: string,
  marks: readonly string[],
): { title: string; company: string } | null {
  const cut = Math.max(...marks.map((m) => s.lastIndexOf(m)));
  if (cut <= 0) return null;
  // The mark found at `cut` is always one of `marks`: `cut` is where one of them was found.
  const mark = marks.find((m) => s.startsWith(m, cut)) ?? "";
  return { title: s.slice(0, cut).trim(), company: s.slice(cut + mark.length).trim() };
}

// A company the NS-410 forms take must read as a name, not a phrase ("Our team", "Acme in Berlin",
// "Acme, a Series B startup"): no comma, its first word no determiner or pronoun, no "team", and
// every word a capitalised one, a digit, a "(YC W24)" part, or "&", "and" or "of". One lowercase
// letter before a capital is still a name ("iOS"); any other lowercase name stays a draft.
const NAME_WORD = /^(?:[\p{Lu}\d(]|[a-z]\p{Lu})|^(?:&|and|of)$/u;
const NOT_A_NAME = /,|^(?:our|the|this|that|these|my|your|their|a|an)\b|\bteams?\b/i;
export const nameLike = (s: string): boolean =>
  s !== "" && !NOT_A_NAME.test(s) && s.split(/\s+/).every((w) => NAME_WORD.test(w));

// A title the NS-410 forms take may not be prose ("Join us as Lead Engineer", "Senior Engineer to
// build our data platform").
export const TITLE_PROSE = /\b(?:to|as|us|our|you|your|we|join)\b/i;

// Places a job feed puts where a company could stand ("Backend Engineer | London | Remote",
// "Berlin - Backend Engineer"), NS-364. A fixed, short list: major cities, countries, US states and
// their codes, and common short forms and regions. A place it lacks reads as before; a company whose
// whole name is on it stays a draft, the safe side. Modes, regions and lists `NOT_COMPANY`
// (feed.ts) already refuses ("Remote", "EMEA", "UK", anything with a comma) aren't repeated here.
const PLACES = new Set([
  // Cities
  "amsterdam",
  "atlanta",
  "austin",
  "bangalore",
  "bengaluru",
  "barcelona",
  "beijing",
  "berlin",
  "boston",
  "boulder",
  "brooklyn",
  "brussels",
  "buenos aires",
  "chicago",
  "copenhagen",
  "dallas",
  "denver",
  "dubai",
  "dublin",
  "edinburgh",
  "frankfurt",
  "hamburg",
  "helsinki",
  "hong kong",
  "houston",
  "hyderabad",
  "istanbul",
  "kyiv",
  "lagos",
  "lisbon",
  "london",
  "los angeles",
  "madrid",
  "manchester",
  "melbourne",
  "mexico city",
  "miami",
  "milan",
  "montreal",
  "moscow",
  "mumbai",
  "munich",
  "nairobi",
  "new york",
  "new york city",
  "oslo",
  "paris",
  "philadelphia",
  "phoenix",
  "portland",
  "prague",
  "pune",
  "raleigh",
  "rome",
  "san diego",
  "san francisco",
  "san jose",
  "santiago",
  "sao paulo",
  "são paulo",
  "seattle",
  "seoul",
  "shanghai",
  "singapore",
  "stockholm",
  "sydney",
  "taipei",
  "tel aviv",
  "tokyo",
  "toronto",
  "vancouver",
  "vienna",
  "warsaw",
  "washington",
  "washington dc",
  "zurich",
  "zürich",
  // Short forms and regions
  "nyc",
  "sf",
  "la",
  "dc",
  "sfo",
  "bay area",
  "sf bay area",
  "silicon valley",
  "europe",
  "north america",
  "latam",
  "americas",
  "asia",
  "africa",
  "global",
  // Countries
  "argentina",
  "australia",
  "austria",
  "belgium",
  "brazil",
  "canada",
  "chile",
  "china",
  "colombia",
  "czechia",
  "denmark",
  "egypt",
  "estonia",
  "finland",
  "france",
  "germany",
  "greece",
  "hungary",
  "india",
  "indonesia",
  "ireland",
  "israel",
  "italy",
  "japan",
  "kenya",
  "mexico",
  "netherlands",
  "new zealand",
  "nigeria",
  "norway",
  "pakistan",
  "philippines",
  "poland",
  "portugal",
  "romania",
  "south africa",
  "south korea",
  "spain",
  "sweden",
  "switzerland",
  "taiwan",
  "turkey",
  "ukraine",
  "united kingdom",
  "united states",
  "usa",
  "u.s.",
  "u.s.a.",
  "u.k.",
  "uae",
  "vietnam",
  // US states
  "alabama",
  "alaska",
  "arizona",
  "arkansas",
  "california",
  "colorado",
  "connecticut",
  "delaware",
  "florida",
  "georgia",
  "hawaii",
  "idaho",
  "illinois",
  "indiana",
  "iowa",
  "kansas",
  "kentucky",
  "louisiana",
  "maine",
  "maryland",
  "massachusetts",
  "michigan",
  "minnesota",
  "mississippi",
  "missouri",
  "montana",
  "nebraska",
  "nevada",
  "new hampshire",
  "new jersey",
  "new mexico",
  "north carolina",
  "north dakota",
  "ohio",
  "oklahoma",
  "oregon",
  "pennsylvania",
  "rhode island",
  "south carolina",
  "south dakota",
  "tennessee",
  "texas",
  "utah",
  "vermont",
  "virginia",
  "west virginia",
  "wisconsin",
  "wyoming",
  // US state codes ("me" for Maine is left out: it is an English word; "la" is under short
  // forms, for both Los Angeles and Louisiana)
  "al",
  "ak",
  "az",
  "ar",
  "ca",
  "co",
  "ct",
  "de",
  "fl",
  "ga",
  "hi",
  "id",
  "il",
  "in",
  "ia",
  "ks",
  "ky",
  "md",
  "ma",
  "mi",
  "mn",
  "ms",
  "mo",
  "mt",
  "ne",
  "nv",
  "nh",
  "nj",
  "nm",
  "ny",
  "nc",
  "nd",
  "oh",
  "ok",
  "or",
  "pa",
  "ri",
  "sc",
  "sd",
  "tn",
  "tx",
  "ut",
  "vt",
  "va",
  "wa",
  "wv",
  "wi",
  "wy",
]);

// True when the whole field (trimmed, any case, spaces folded) is a known place: never a word
// inside it, so "Boston Dynamics" is still a company.
export const isKnownPlace = (field: string): boolean =>
  PLACES.has(field.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase());
