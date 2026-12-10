import type { DismissResult, DuplicateSuggestionItem, SuggestedJob } from "@northstar/db";

// `jobs dupes` (NS-129 slice 3): the newest duplicate suggestions, each pair with both jobs'
// titles, companies and ids and how alike they are, for Paul to compare in his terminal. Nothing
// here merges, edits or deletes a job. Since NS-284 `jobs dupes dismiss <job-id> <job-id>` says a
// listed pair isn't the same job, so it leaves the list for good.

export type DupesCliDeps = {
  list: () => Promise<DuplicateSuggestionItem[]>;
  // dismissDuplicateSuggestion for the candidate.
  dismiss?: (suggestionId: string) => Promise<DismissResult>;
};

export const DUPES_USAGE = "usage: jobs dupes";
export const DISMISS_USAGE = "usage: jobs dupes dismiss <job-id> <job-id>";

// Returns null when the arguments aren't a `jobs dupes` command, so the caller prints its usage.
export async function dupesCommand(
  deps: DupesCliDeps & { print: (line: string) => void },
  argv: string[],
): Promise<number | null> {
  const [command, ...extra] = argv;
  if (command !== "dupes") return null;
  if (extra[0] === "dismiss" && deps.dismiss !== undefined) {
    return dismissCommand({ ...deps, dismiss: deps.dismiss }, extra.slice(1));
  }
  if (extra.length > 0) {
    deps.print(DUPES_USAGE);
    return 1;
  }
  const items = await deps.list();
  if (items.length === 0) {
    deps.print("No duplicate suggestions yet.");
    return 0;
  }
  deps.print(
    `${items.length} pair${items.length === 1 ? "" : "s"} that look like the same role (newest first):`,
  );
  for (const item of items) {
    const [a, b] = item.jobs;
    deps.print(`${Math.round(item.similarity * 100)}% alike`);
    deps.print(`  ${describe(a)}`);
    deps.print(`  ${describe(b)}`);
  }
  deps.print("Nothing was merged. Compare them with jobs why <job-id>.");
  return 0;
}

// Titles and companies come from job pages (untrusted): line breaks are flattened so a stored
// title can't print a line of its own, such as a forged "Nothing was merged".
const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029\u0085]+/g, " ");
const describe = (j: SuggestedJob) =>
  `${oneLine(j.title ?? "(no title)")} at ${oneLine(j.company ?? "(no company)")} (${j.jobId})`;

// `jobs dupes dismiss <job-id> <job-id>`: the pair as `jobs dupes` lists it, either way round.
async function dismissCommand(
  deps: DupesCliDeps & {
    dismiss: NonNullable<DupesCliDeps["dismiss"]>;
    print: (line: string) => void;
  },
  args: string[],
): Promise<number> {
  const [first, second, ...rest] = args;
  if (first === undefined || second === undefined || rest.length > 0 || first === second) {
    deps.print(DISMISS_USAGE);
    return 1;
  }
  const pair = [first, second].sort().join(" ");
  const item = (await deps.list()).find(
    (i) => [i.jobs[0].jobId, i.jobs[1].jobId].sort().join(" ") === pair,
  );
  if (item === undefined) {
    deps.print("Those two jobs aren't a listed pair. See jobs dupes.");
    return 1;
  }
  const result = await deps.dismiss(item.suggestionId);
  if (!result.ok) {
    deps.print("Those two jobs aren't a listed pair. See jobs dupes.");
    return 1;
  }
  deps.print(
    result.status === "dismissed"
      ? "Noted: those two aren't the same job. Nothing was merged."
      : "You already said those two aren't the same job.",
  );
  return 0;
}
