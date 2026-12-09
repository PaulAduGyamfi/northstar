// A stand-in for Northstar's API, only for NS-366's screenshots (never part of the app). It answers
// the signed-in session and the reads the pages make with synthetic data: invented companies and
// roles, no real person. Every other read answers 503, so that part of a page shows its own
// "can't be read" state. Run: node specs/NS-366/shots/stand-in-api.mjs [port] (default 8899),
// then build and start the web app with NORTHSTAR_API_ORIGIN=http://127.0.0.1:<port>.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8899);
const now = Date.now();
const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();

const app = (id, status, title, company, minutes, progress, fit = 82) => ({
  applicationId: id,
  status,
  jobTitle: title,
  company,
  ats: "greenhouse",
  fitScore: fit,
  fitBand: "queue",
  createdAt: ago(minutes + 600),
  updatedAt: ago(minutes),
  progress,
});

const applications = [
  app("a1", "submitted", "Backend Engineer", "Globex Example", 35, { step: "sent", needs: null }),
  app("a2", "queued", "Platform Engineer", "Initech Example", 4, {
    step: "tailoring",
    needs: null,
    estimate: { startedAt: ago(2), usualMinutes: 5 },
  }),
  app("a3", "needs_human", "Staff Engineer", "Umbrella Example", 120, {
    step: "needs_you",
    needs: { no_bank_answer: 2 },
  }),
  app("a4", "awaiting_approval", "Data Engineer", "Hooli Example", 60, {
    step: "waiting",
    needs: null,
  }),
  app("a5", "submitting", "Site Reliability Engineer", "Vandelay Example", 1, {
    step: "sending",
    needs: null,
    estimate: { startedAt: ago(1), usualMinutes: 3 },
  }),
  app("a6", "rejected", "Software Engineer", "Soylent Example", 2900, {
    step: "closed",
    needs: null,
  }),
  app("a7", "in_process", "Senior Engineer", "Stark Example", 1500, {
    step: "interviewing",
    needs: null,
  }),
];

const job = (rank, title, company, location, hours, score) => ({
  rank,
  title,
  company,
  location,
  remote: location === "Remote" ? "remote" : "hybrid",
  ageHours: hours,
  fit: { score, band: score >= 75 ? "queue" : "suggest", reason: "strong_match", stretch: false },
  url: `https://example.com/jobs/${rank}`,
  why: null,
  id: `j${rank}`,
  application: null,
  appliedAtCompany: false,
});

const bodies = {
  "/me": { user: "paul" },
  "/system/health": { overall: "healthy", subsystems: [] },
  "/feed": {
    items: [
      {
        position: "3",
        occurredAt: ago(4),
        type: "resume.tailored",
        actor: "system",
        line: "Tailored your resume for this job",
        jobTitle: "Platform Engineer",
        company: "Initech Example",
        jobKey: "k2",
      },
      {
        position: "2",
        occurredAt: ago(35),
        type: "application.submitted",
        actor: "system",
        line: "Application sent",
        jobTitle: "Backend Engineer",
        company: "Globex Example",
        jobKey: "k1",
      },
      {
        position: "1",
        occurredAt: ago(90),
        type: "job.saved",
        actor: "system",
        line: "Northstar saved a new job",
        jobTitle: "Data Engineer",
        company: "Hooli Example",
        jobKey: "k4",
      },
    ],
  },
  "/applications": { items: applications },
  "/jobs": {
    role: null,
    more: false,
    added: [],
    jobs: [
      job(1, "Backend Engineer", "Pied Piper Example", "Remote", 0.3, 91),
      job(2, "Platform Engineer", "Wonka Example", "Lisbon", 2, 86),
      job(3, "Staff Engineer", "Acme Example", "Remote", 5, 79),
      job(4, "Data Engineer", "Tyrell Example", "Berlin", 9, 74),
      job(5, "Software Engineer", "Cyberdyne Example", "Remote", 20, 71),
    ],
  },
  // Any application's timeline is the Umbrella one: it stopped at a question for Paul.
  "/applications/timeline": {
    application: applications[2],
    postingUrl: "https://example.com/jobs/umbrella",
    items: [
      {
        occurredAt: ago(300),
        type: "job.saved",
        actor: "system",
        line: "Northstar saved a new job",
      },
      {
        occurredAt: ago(240),
        type: "resume.tailored",
        actor: "system",
        line: "Tailored your resume for this job",
      },
      {
        occurredAt: ago(120),
        type: "package.needs_human",
        actor: "system",
        line: "The application package needs you: 2 items",
      },
    ],
  },
  "/applications/questions": {
    questions: [
      {
        fieldName: "question_1",
        question: "Tell us about a system you built that you're proud of.",
        maxLength: 2000,
        waiting: false,
      },
    ],
  },
  "/settings/features": {
    preset: "assisted",
    features: [
      { key: "queue_daily_cap", kind: "count", value: 10, min: 1, max: 25, setByYou: true },
    ],
  },
  "/settings/send-for-me": {
    on: true,
    rule: { minFit: 85, allowHighConfidenceAnswers: false, maxFreeTextWords: 0, maxPerDay: 5 },
    otherRules: 0,
  },
  "/settings/jobs": {
    set: true,
    values: {
      titles: ["Backend Engineer", "Platform Engineer", "Site Reliability Engineer"],
      seniority: [],
      locations: ["Remote"],
      remote: ["remote"],
      dealbreakers: [],
      compFloor: null,
      compTarget: null,
      currency: "USD",
    },
  },
  "/handoffs": { items: [] },
  "/approvals": { items: [] },
  "/dead-letters": { items: [] },
  "/interviews": { items: [] },
  "/setup": {
    resume: true,
    contact: true,
    factualAnswers: true,
    preferences: true,
    watchedBoard: true,
    notifications: true,
    running: true,
    googleWorking: true,
  },
};

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  const body = bodies[path];
  res.writeHead(body ? 200 : 503, { "content-type": "application/json" });
  res.end(JSON.stringify(body ?? { error: "stand_in" }));
}).listen(port, "127.0.0.1", () => console.log(`stand-in API on ${port}`));
