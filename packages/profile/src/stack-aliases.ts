import { namesStackTerm } from "@northstar/domain";
import { normalize } from "./validate.js";

// Other spellings of a technology (NS-566, PRF-005, TLR-004): plain code, a fixed list reviewed
// by hand, never written by a model. Keyword checks count a skill as named when any spelling
// appears, so "Postgres" on a resume covers a posting's "PostgreSQL". This changes scoring only:
// nothing is written on a resume or profile, so no claim is added (ADR-0004).

// One other spelling. `exactCase` for a short form that other names contain in lower case
// ("next.js" holds "js", which isn't JavaScript).
export type Spelling = { name: string; exactCase: boolean };

const any = (name: string): Spelling => ({ name, exactCase: false });
const exact = (name: string): Spelling => ({ name, exactCase: true });

// Keyed by a STACK_TERMS name (the keyword a finding shows). Left out on purpose: "TS" (also a
// security clearance, "TS/SCI"), "Node" (an everyday word), "AngularJS" (a different framework
// from Angular) and anything that is a different technology, however close (Java, JavaScript).
export const STACK_ALIASES: Readonly<Record<string, readonly Spelling[]>> = {
  PostgreSQL: [any("Postgres")],
  JavaScript: [exact("JS")],
  Kubernetes: [any("K8s")],
  Go: [any("Golang")],
  "Node.js": [any("NodeJS")],
  React: [any("ReactJS")],
  Vue: [any("VueJS")],
  MongoDB: [any("Mongo")],
  GCP: [any("Google Cloud")],
  AWS: [any("Amazon Web Services")],
  ".NET": [any("dotnet")],
};

// Each group's every spelling, by its name in lower case, for finding a word's group.
const GROUP_OF = new Map<string, string>(
  Object.entries(STACK_ALIASES).flatMap(([term, aliases]) => [
    [term.toLowerCase(), term],
    ...aliases.map((a): [string, string] => [a.name.toLowerCase(), term]),
  ]),
);

// The STACK_TERMS name a word is a spelling of, ignoring case, or null when it is in no group.
export function sameStackTerm(word: string): string | null {
  return GROUP_OF.get(word.trim().toLowerCase()) ?? null;
}

// Characters that continue a name, as in packages/domain's `namesWhole`, plus a dot before a
// spelling: an alias after a dot is the end of another name ("Node.JS", "D3.JS"), never the
// technology itself.
const NAME_CHAR = "A-Za-z0-9+#";
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// True when `text` names the spelling as a whole name, never right after a dot.
function namesAlias(text: string, { name, exactCase }: Spelling): boolean {
  const pattern = `(?<![.${NAME_CHAR}])${escapeRegex(name)}(?![${NAME_CHAR}])`;
  return new RegExp(pattern, exactCase ? "" : "i").test(text);
}

// True when `text` names `term` or another spelling of it, each as a whole name. The group's
// own name keeps STACK_TERMS' capital rule ("Go", not "go live"); a term in no group is matched
// as a stack term on its own.
export function namesSpellingOf(text: string, term: string): boolean {
  const group = sameStackTerm(term);
  if (group === null) return namesStackTerm(text, term);
  return (
    namesStackTerm(text, group) || (STACK_ALIASES[group] ?? []).some((a) => namesAlias(text, a))
  );
}

// True when a tag is exactly one of the term's spellings, ignoring case and typography. A tag is a
// whole entry (a GitHub topic, a LinkedIn skill), so "node.js" never stands for JavaScript.
export function tagIsSpellingOf(tag: string, term: string): boolean {
  const group = sameStackTerm(normalize(tag));
  return group !== null && group === sameStackTerm(term);
}
