import type { PreferenceValues } from "@northstar/db";
import type { Extraction } from "../extraction.js";
import { placeCheck, titleFit } from "./score.js";

// Shared by seeding and polling boards Northstar found (NS-330), so the poll loop needn't load the
// Common Crawl reader.
// Does one posting match what Paul looks for? A title that shares words with one of his titles,
// in a place that isn't known to be wrong. A job with no title never matches.
export function matchesPaul(x: Extraction, prefs: PreferenceValues): boolean {
  const f = x.fields;
  const job = {
    id: "",
    title: f.title,
    location: f.location,
    remote: f.remote,
    salaryMin: f.salaryMin,
    salaryMax: f.salaryMax,
    salaryCurrency: f.salaryCurrency,
    salaryPeriod: f.salaryPeriod,
    seniority: f.seniority,
    requirements: f.requirements,
    niceToHaves: f.niceToHaves,
    description: null,
  };
  const [, title] = titleFit(job, prefs);
  if (title.status !== "exact" && title.status !== "partial") return false;
  return placeCheck(job, prefs).status !== "mismatch";
}
