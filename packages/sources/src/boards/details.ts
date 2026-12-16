import { z } from "zod";
import { safeJson } from "../ats/greenhouse.js";
import { workday } from "../ats/workday.js";
import { htmlToText } from "../extraction.js";
import { type FetchDeps, safeFetch } from "../fetch.js";
import type { PostingDetail } from "./types.js";

// One posting's description from its ATS's public JSON (NS-374 item 30), for the two board
// listings that carry none (Workday, SmartRecruiters). The poll reads it only for a posting it is
// about to save, so a job's requirements can be scored. Every request goes through safeFetch.

// The details answered no description we can use: a non-200, a shape we don't know, or no text.
// The poll saves the posting without a description; the message is plain words, never the body.
// `status` is the HTTP status when the posting answered with one (#794 item 30's backfill tells a
// posting that is gone from an ATS that is failing); null when the reader gives none (Workday's).
export class DetailUnavailable extends Error {
  override name = "DetailUnavailable";
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

// The job ad's text sections, as SmartRecruiters' public posting API gives them (HTML).
const SrSection = z.object({ text: z.string().optional() }).optional();
const SrDetail = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  jobAd: z.object({
    sections: z.object({
      jobDescription: SrSection,
      qualifications: SrSection,
      additionalInformation: SrSection,
    }),
  }),
});

export async function readPostingDetail(
  deps: FetchDeps,
  ref: PostingDetail,
  now: Date,
): Promise<string> {
  switch (ref.kind) {
    case "workday": {
      // The reader `jobs add` uses for a Workday link, on the job path the listing gave.
      let status: number | null = null;
      const x = await workday({ ...deps, now: () => now }, { ...ref, postingId: "" }, (s) => {
        status = s;
      });
      const text = x?.fields.description?.trim();
      if (!text) {
        // A non-200 carries its status, so a caller can tell a failing site from a gone posting.
        throw status === null || status === 200
          ? new DetailUnavailable("the Workday posting had no description")
          : new DetailUnavailable(`the Workday posting answered ${status}`, status);
      }
      return text;
    }
    case "smartrecruiters": {
      const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(
        ref.company,
      )}/postings/${encodeURIComponent(ref.id)}`;
      const res = await safeFetch(deps, url);
      if (res.status !== 200) {
        throw new DetailUnavailable(`the posting answered ${res.status}`, res.status);
      }
      const parsed = SrDetail.safeParse(safeJson(res.body));
      if (!parsed.success || (parsed.data.id !== undefined && String(parsed.data.id) !== ref.id)) {
        throw new DetailUnavailable("the posting's response didn't have the expected shape");
      }
      const s = parsed.data.jobAd.sections;
      // The role, what it asks for and the rest; the company's own blurb is left out.
      const text = [s.jobDescription, s.qualifications, s.additionalInformation]
        .map((part) => (part?.text ? htmlToText(part.text) : ""))
        .filter(Boolean)
        .join("\n\n")
        .trim();
      if (!text) throw new DetailUnavailable("the posting had no description");
      return text;
    }
  }
}
