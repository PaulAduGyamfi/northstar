import { pdfToText } from "../text.js";
import { pageCounter, type RenderedPdf, renderResumePdf } from "./pdf.js";
import { renderResumeText } from "./render.js";
import { atsParseCheck, type PreSendScore, preSendScore } from "./score.js";
import { tailorResume } from "./tailor.js";
import type { Line, MasterResume, TailoredResume, TailorJob } from "./types.js";

// The page budget and the pre-send check on the real PDF (TLR-001, TLR-004, NS-145).

export type FittedResume = { resume: TailoredResume; pdf: RenderedPdf };

// A tailored resume's page budget (TLR-001): one page unless a caller says otherwise.
export const RESUME_MAX_PAGES = 1;

// The most lines that fit `maxPages` rendered pages, measured on the PDF rather than guessed with
// a line count. Fewer lines never take more pages: the tailor's drop order (its tiers, NS-424)
// depends on the master, the job and Paul's choices, never on the budget, so a smaller budget
// drops a superset of lines, and a binary search over the line budget finds the
// largest that fits in a handful of layouts. Never below one line: a resume that can't fit even
// then comes back with its page count, so the caller sees it.
export async function tailorToPages(
  master: MasterResume,
  job: TailorJob,
  options: {
    maxPages?: number;
    summary?: Line[];
    // Paul's choices for the job (NS-413): see TailorOptions.
    keep?: ReadonlySet<string>;
    leaveOut?: ReadonlySet<string>;
  } = {},
): Promise<FittedResume> {
  const maxPages = options.maxPages ?? RESUME_MAX_PAGES;
  const choices = {
    ...(options.keep === undefined ? {} : { keep: options.keep }),
    ...(options.leaveOut === undefined ? {} : { leaveOut: options.leaveOut }),
  };
  const build = (maxLines: number) => {
    const resume = tailorResume(master, job, { maxLines, ...choices });
    if (options.summary !== undefined) resume.summary = options.summary;
    return resume;
  };
  const render = async (resume: TailoredResume): Promise<FittedResume> => {
    return { resume, pdf: await renderResumePdf(resume, master) };
  };
  const all = build(Math.max(1, master.atoms.length));
  // Count pages with the PDF's own layout and no drawing (NS-482): only the resume returned is
  // rendered, so a long master costs one render, not three.
  const pages = await pageCounter(master, all);
  if (pages(all) <= maxPages) return render(all);
  // Invariant: `best` fits (or is the one-line fallback); every budget above `high` doesn't.
  const best = build(1);
  if (pages(best) > maxPages) return render(best);
  let chosen = best;
  let low = 2;
  let high = master.atoms.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const tried = build(mid);
    if (pages(tried) <= maxPages) {
      chosen = tried;
      low = mid + 1;
    } else high = mid - 1;
  }
  return render(chosen);
}

// The pre-send score with its ATS check run on the text our own reader gets back from the
// rendered PDF (TLR-004's acceptance criterion), not on the text the PDF was made from.
export async function preSendScoreFromPdf(input: {
  master: MasterResume;
  job: TailorJob;
  resume: TailoredResume;
  pdf: Uint8Array;
}): Promise<PreSendScore> {
  const reparsed = await pdfToText(input.pdf);
  // Title and keywords are scored without the contact block (NS-333): a word of Paul's name or
  // email is no evidence for the job. The ATS check reads the whole render, contact included.
  const scored = preSendScore({
    master: input.master,
    job: input.job,
    resume: input.resume,
    rendered: renderResumeText(input.resume, { ...input.master, contact: null }),
    reparsed,
  });
  return { ...scored, ats: atsParseCheck(renderResumeText(input.resume, input.master), reparsed) };
}
