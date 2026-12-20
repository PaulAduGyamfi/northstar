import { answerDraftEval } from "./sets/answer-draft.js";
import { careerDnaPreviewEval } from "./sets/career-dna-preview.js";
import { academicSkillsEval, courseSectionSkillsEval } from "./sets/course-skills.js";
import { coverLetterEval } from "./sets/cover-letter.js";
import { formMapEval } from "./sets/form-map.js";
import { interviewBriefSummaryEval } from "./sets/interview-brief-summary.js";
import { jobExtractEval } from "./sets/job-extract.js";
import { jobMatchEval } from "./sets/job-match.js";
import { mailClassifyEval } from "./sets/mail-classify.js";
import { outreachDraftEval } from "./sets/outreach-draft.js";
import { positioningThesisEval } from "./sets/positioning-thesis.js";
import { profileCopyDraftEval } from "./sets/profile-copy-draft.js";
import { profileExtractEval } from "./sets/profile-extract.js";
import { questionConfirmEval } from "./sets/question-confirm.js";
import { recruiterExtractEval } from "./sets/recruiter-extract.js";
import { replyDraftEval } from "./sets/reply-draft.js";
import { resumeTailorEval } from "./sets/resume-tailor.js";
import { storyDraftEval } from "./sets/story-draft.js";
import { udemySectionSkillsEval } from "./sets/udemy-section-skills.js";
import { verificationExtractEval } from "./sets/verification-extract.js";
import type { RegisteredEval } from "./types.js";

// Every route's eval set, by route name. `eval --all` (CI) replays each one.
export const registry: Readonly<Record<string, RegisteredEval>> = {
  "answer-draft": answerDraftEval,
  "cover-letter": coverLetterEval,
  "form-map": formMapEval,
  "interview-brief-summary": interviewBriefSummaryEval,
  "job-extract": jobExtractEval,
  "job-match": jobMatchEval,
  "mail-classify": mailClassifyEval,
  "outreach-draft": outreachDraftEval,
  "positioning-thesis": positioningThesisEval,
  "profile-copy-draft": profileCopyDraftEval,
  "profile-extract": profileExtractEval,
  "career-dna-preview": careerDnaPreviewEval,
  "question-confirm": questionConfirmEval,
  "recruiter-extract": recruiterExtractEval,
  "reply-draft": replyDraftEval,
  "resume-tailor": resumeTailorEval,
  "story-draft": storyDraftEval,
  "coursework-skills": academicSkillsEval,
  "course-section-skills": courseSectionSkillsEval,
  "udemy-section-skills": udemySectionSkillsEval,
  "verification-extract": verificationExtractEval,
};
