// Synthetic answers shaped like the job-data provider's documented schema (NS-514: the developer
// portal's `active-ats` and `expired-ats` pages, read 2026-12-18). Invented companies and ids,
// example.com for their sites and emails; posting links use real ATS hosts only so the parser
// keeps them. No answer was recorded from the real API.

// A career-site job, with fields Northstar must never keep beside the ones it reads.
export const atsJob = {
  id: 1_900_000_001,
  title: "Backend Engineer",
  organization: "Globex",
  organization_url: "https://globex.example.com",
  date_posted: "2026-12-17T08:00:00Z",
  date_created: "2026-12-17T09:00:00Z",
  date_valid_through: null,
  locations_normalized: ["Austin, Texas, United States"],
  location_type: null,
  url: "https://boards.greenhouse.io/globex/jobs/1234567",
  source: "greenhouse",
  source_type: "ats",
  source_domain: "boards.greenhouse.io",
  description_text: "Build the payments API.",
  ai_key_skills: ["Go", "Postgres"],
  ai_visa_sponsorship: true,
  ai_hiring_manager_name: "Dana Example",
  ai_hiring_manager_email_address: "dana@example.com",
  ai_salary_min_value: 150000,
  org_linkedin_slug: "globex",
};

export const remoteJob = {
  ...atsJob,
  id: 1_900_000_002,
  title: "Platform Engineer",
  organization: "Initech",
  url: "https://jobs.ashbyhq.com/initech/0b0c0d0e-1111-2222-3333-444455556666",
  location_type: "TELECOMMUTE",
  locations_normalized: null,
  description_text: null,
  date_posted: null,
};

// What the career-site feed must never pass on.
export const jobBoardJob = { ...atsJob, id: 1_900_000_003, source_type: "jobboard" };
export const plainHttpJob = {
  ...atsJob,
  id: 1_900_000_004,
  url: "http://globex.example.com/jobs/1",
};
export const prohibitedJob = {
  ...atsJob,
  id: 1_900_000_005,
  url: "https://www.linkedin.com/jobs/view/123",
};
export const noTitleJob = { ...atsJob, id: 1_900_000_006, title: "" };

export const expiredIds = [1_900_000_010, 1_900_000_011];
