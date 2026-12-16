import { oraclePostingUrl } from "@northstar/domain";
import { z } from "zod";
import { dateOrNull, type Extraction, emptyFields, htmlToText, remoteFrom } from "../extraction.js";
import { type FetchDeps, safeFetch } from "../fetch.js";
import { safeJson } from "./greenhouse.js";

// Verified public Candidate Experience boards. Their HTML shell lacks a JobPosting.
// The public job-detail response contains no reliable employer name. Only these
// exact board identities can supply one, never a caller or a URL query.
const BOARDS = new Map([
  ["jpmc.fa.oraclecloud.com/CX_1001", "JPMorgan Chase"],
  ["egug.fa.us2.oraclecloud.com/CX_1", "American Express"],
]);

export function oracleDetails(link: string) {
  const applyUrl = oraclePostingUrl(link);
  if (!applyUrl) return null;
  const url = new URL(applyUrl);
  const match = /^\/hcmUI\/CandidateExperience\/en\/sites\/(\w+)\/job\/(\d{1,20})$/.exec(
    url.pathname,
  );
  const site = match?.[1];
  const id = match?.[2];
  const company = BOARDS.get(`${url.hostname}/${site}`);
  if (!site || !id || !company) return null;
  const endpoint =
    `${url.origin}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails` +
    `?onlyData=true&finder=ById;Id=${id},siteNumber=${site}`;
  return { applyUrl, endpoint, id, company };
}

const Posting = z.object({
  Id: z.string(),
  Title: z.string().trim().min(1),
  PrimaryLocation: z.string().nullish(),
  WorkplaceType: z.string().nullish(),
  ExternalDescriptionStr: z.string(),
  ExternalResponsibilitiesStr: z.string().nullish(),
  ExternalQualificationsStr: z.string().nullish(),
  ExternalPostedStartDate: z.string().nullish(),
  ExternalPostedEndDate: z.string().nullish(),
});
const Response = z.object({ items: z.tuple([Posting]), hasMore: z.literal(false) });

export async function oracle(
  deps: FetchDeps & { now: () => Date },
  target: NonNullable<ReturnType<typeof oracleDetails>>,
): Promise<Extraction | null> {
  const response = await safeFetch(deps, target.endpoint, { followRedirects: false });
  if (response.status !== 200) return null;
  const result = Response.safeParse(safeJson(response.body));
  if (!result.success) return null;
  const [job] = result.data.items;
  const end = dateOrNull(job.ExternalPostedEndDate);
  if (job.Id !== target.id || (end && end <= deps.now())) return null;
  const description = [
    job.ExternalDescriptionStr,
    job.ExternalResponsibilitiesStr,
    job.ExternalQualificationsStr,
  ]
    .map((text) => htmlToText(text ?? ""))
    .filter(Boolean)
    .join("\n\n");
  if (!description) return null;
  return {
    method: "ats_api",
    // Oracle packages derive their identity from the saved URL, not a typed ATS source.
    ats: null,
    atsPostingId: null,
    fields: {
      ...emptyFields(),
      title: job.Title,
      company: target.company,
      location: job.PrimaryLocation ?? null,
      remote: remoteFrom(job.WorkplaceType, job.PrimaryLocation),
      applyUrl: target.applyUrl,
      description,
      postedAt: dateOrNull(job.ExternalPostedStartDate),
    },
  };
}
