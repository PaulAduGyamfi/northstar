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

const approval = (requestId, kind, minutes, jobTitle, company, routine = false) => ({
  requestId,
  kind,
  subject: `${kind}:${requestId}`,
  requestedAt: ago(minutes),
  edited: false,
  jobTitle,
  company,
  site: null,
  routine,
});

const thread = (id, messages, minutes, vouchedBy, kind) => ({
  gmailThreadId: id,
  gmailUrl: `https://mail.google.com/mail/u/0/#all/${id}`,
  messages,
  lastReceivedAt: ago(minutes),
  step: "sender",
  vouchedBy,
  kind,
});

const inboxApp = (applicationId, jobTitle, company, status, threads) => ({
  applicationId,
  jobTitle,
  company,
  status,
  startedBy: "northstar",
  submittedVia: "approved",
  threads,
});

const part = (subsystem, kind, health, reason) => ({
  subsystem,
  kind,
  health,
  reason,
  retryAt: null,
});

const bodies = {
  "/me": { user: "paul" },
  "/system/health": {
    overall: "healthy",
    subsystems: [
      part("worker:pipeline", "worker", "healthy", "Running"),
      part("worker:apply-browser", "worker", "healthy", "Running"),
      part("anthropic", "dependency", "healthy", "Working"),
      part("google:grant", "connection", "healthy", "Connected"),
      part("auto_apply", "switch", "healthy", "On"),
      part("push", "switch", "healthy", "On"),
    ],
  },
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
  // One application stopped at questions only Paul can answer (NS-361), so "Finish it yourself"
  // shows on Activity (NS-328 slice 4l).
  "/handoffs": {
    items: [
      {
        handoffId: "h1",
        applicationId: "a3",
        ats: "greenhouse",
        reason: "unmapped_required",
        applyUrl: "https://example.com/apply/3",
        createdAt: ago(100),
        missing: { labels: ["Why do you want to work here?"], others: 1 },
      },
    ],
  },
  "/approvals": {
    items: [
      approval("r1", "application_package", 50, "Data Engineer", "Hooli Example"),
      approval("r2", "application_package", 30, "Backend Engineer", "Acme Example"),
      approval("r3", "answer", 40, "Staff Engineer", "Umbrella Example", true),
      approval("r4", "prep_plan", 25, "Senior Engineer", "Stark Example", true),
      approval("r5", "email_reply", 20, "Backend Engineer", "Globex Example", true),
    ],
  },
  "/inbox": {
    applications: [
      inboxApp(
        "00000000-0000-4000-8000-000000000007",
        "Senior Engineer",
        "Stark Example",
        "in_process",
        [thread("a1", 3, 90, "company", "interview_request")],
      ),
      inboxApp(
        "00000000-0000-4000-8000-000000000001",
        "Backend Engineer",
        "Globex Example",
        "submitted",
        [thread("b2", 1, 300, "ats", "confirmation")],
      ),
    ],
    queued: [
      {
        gmailThreadId: "c3",
        gmailUrl: "https://mail.google.com/mail/u/0/#all/c3",
        messages: 2,
        lastReceivedAt: ago(200),
        reason: "no_match",
        recruiterGrade: {
          grade: "B",
          reasons: ["title_match", "pay_in_range"],
          confidence: "normal",
        },
      },
    ],
  },
  "/inbox/link-targets": {
    items: [
      {
        applicationId: "00000000-0000-4000-8000-000000000004",
        jobTitle: "Data Engineer",
        company: "Hooli Example",
      },
    ],
  },
  "/inbox/status-proposals": { items: [] },
  "/system/spend": {
    todayUsd: 0.42,
    monthUsd: 6.3,
    dailyCapUsd: 3,
    monthlyCapUsd: 40,
    paused: [],
    routes: [
      {
        route: "mail-classify",
        todayCalls: 18,
        todayUsd: 0.21,
        monthCalls: 310,
        monthUsd: 3.1,
        dailyCapUsd: null,
        paused: false,
      },
      {
        route: "answer-draft",
        todayCalls: 3,
        todayUsd: 0.15,
        monthCalls: 41,
        monthUsd: 2.2,
        dailyCapUsd: 1,
        paused: false,
      },
    ],
  },
  "/dead-letters": {
    items: [
      {
        deadLetterId: "d1",
        kind: "jobs.poll",
        reasonCode: "poll_failed",
        attempts: 3,
        deadAt: ago(80),
      },
    ],
  },
  "/interviews": {
    items: [
      {
        detectionId: "d1",
        applicationId: "a7",
        format: "technical",
        start: ago(-60 * 26),
        end: ago(-60 * 27),
        interviewerCount: 2,
        decision: "confirmed",
        jobTitle: "Senior Engineer",
        company: "Stark Example",
      },
      {
        detectionId: "d2",
        applicationId: "a4",
        format: "phone_screen",
        start: ago(-60 * 74),
        end: ago(-60 * 74.5),
        interviewerCount: 1,
        decision: null,
        jobTitle: "Data Engineer",
        company: "Hooli Example",
      },
    ],
  },
  // The interview brief (NS-283 slice 3b): every line cites where it came from.
  "/interviews/brief": {
    company: "Stark Example",
    leftOut: 1,
    lines: [
      {
        section: "role",
        text: "Senior Engineer",
        sources: [{ kind: "posting", label: "Senior Engineer" }],
      },
      {
        section: "about",
        text: "Stark Example builds tools that help small clinics book patients.",
        sources: [{ kind: "posting", label: "Senior Engineer" }],
      },
      {
        section: "match",
        text: "Experience running Postgres in production",
        sources: [
          { kind: "resume", label: "Moved the booking service to Postgres with no downtime" },
          { kind: "story", label: "The weekend migration" },
        ],
      },
      {
        section: "match",
        text: "Leading a small team",
        sources: [{ kind: "resume", label: "Led a team of four engineers" }],
      },
      {
        section: "gap",
        text: "Kubernetes in production",
        sources: [{ kind: "posting", label: "Senior Engineer" }],
      },
      {
        section: "roles",
        text: "Platform Engineer",
        sources: [{ kind: "posting", label: "Platform Engineer" }],
      },
      {
        section: "stack",
        text: "TypeScript",
        sources: [{ kind: "posting", label: "Senior Engineer" }],
      },
      {
        section: "stack",
        text: "Postgres",
        sources: [{ kind: "posting", label: "Senior Engineer" }],
      },
    ],
  },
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

// A second argument picks a mode for the empty and broken screens (NS-328 slice 4k): "empty"
// answers every list with nothing, and "broken" answers only the session, so every read fails.
const mode = process.argv[3] ?? "full";
const emptied = (body) =>
  Object.fromEntries(
    Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? [] : value]),
  );
const answer = (path) => {
  const body = bodies[path];
  if (mode === "broken") return path === "/me" ? body : undefined;
  if (mode === "empty" && body && typeof body === "object") return emptied(body);
  return body;
};

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  const body = answer(path);
  res.writeHead(body ? 200 : 503, { "content-type": "application/json" });
  res.end(JSON.stringify(body ?? { error: "stand_in" }));
}).listen(port, "127.0.0.1", () => console.log(`stand-in API on ${port}`));
