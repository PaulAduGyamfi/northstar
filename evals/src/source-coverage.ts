import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sourceCoverage } from "@northstar/sources";

const share = (count: number, total: number) =>
  total === 0 ? "n/a" : `${count}/${total} (${((100 * count) / total).toFixed(1)}%)`;

export function coverageReport(input: unknown): string[] {
  const result = sourceCoverage(input);
  const ages = (m: typeof result.added) =>
    `${m.underHour} under 1h, ${m.underDay} under 24h, ${m.unknownAge} age unknown`;
  const line = (label: string, feed: typeof result.current) =>
    `${label}: ${feed.unique} unique, duplicates ${share(feed.duplicates, feed.rows)}, relevant ${share(feed.matched, feed.unique)}, coverage ${share(feed.matched, result.relevant)}. Relevant ages: ${ages(feed)}.`;
  return [
    line("Current", result.current),
    line("Candidate", result.candidate),
    `Additional relevant openings: ${result.added.matched}. Of these: ${ages(result.added)}.`,
    `Combined coverage: ${share(result.combined, result.relevant)}.`,
  ];
}

export function compareSources(
  root: string,
  args: string[],
  print: (line: string) => void,
): number {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--private")) {
    print("usage: eval source-coverage [--private]");
    return 1;
  }
  const local = args[0] === "--private";
  const file = local ? "private/snapshot.json" : "sample.json";
  try {
    const input: unknown = JSON.parse(readFileSync(join(root, "source-coverage", file), "utf8"));
    const lines = coverageReport(input);
    print(local ? "Private source comparison" : "Synthetic example only");
    for (const line of lines) print(line);
    return 0;
  } catch {
    // Parsing and validation errors may include private labels. Never echo them.
    print(
      `Check source-coverage/${file} for missing data, invalid dates and unmatched or repeated reference keys.`,
    );
    return 1;
  }
}
