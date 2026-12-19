import cloudflare from "@web/public/companies/cloudflare.com.png";
import github from "@web/public/companies/github.com.png";
import notion from "@web/public/companies/notion.so.png";
import vercel from "@web/public/companies/vercel.com.png";
import { jobs } from "../examples";

// The same fictional work history follows Alex through every role in the demo.
const details = [
  [
    "remote",
    2,
    "Design reusable components and collaborate with engineering to make design systems easier to adopt.",
  ],
  [
    "hybrid",
    5,
    "Interview listeners, test onboarding flows and share research that helps new users discover music.",
  ],
  [
    "onsite",
    39,
    "Work with designers to prototype an accessible booking flow and ship it in React.",
  ],
  [
    "remote",
    71,
    "Simplify checkout on mobile. Run usability sessions with buyers and test new payment experiences.",
  ],
];
const extra = [
  // Reuse evidence from Alex’s existing profile when a different role calls for it.
  [
    2,
    "GitHub",
    github,
    "Frontend Engineer",
    "Austin, TX",
    "hybrid",
    8,
    89,
    "Build accessible components for developers reviewing code. Test with keyboard and screen reader users.",
    "I’d like to make reviewing a pull request easier for anyone working with a keyboard.",
  ],
  [
    0,
    "Notion",
    notion,
    "Design Systems Lead",
    "New York",
    "hybrid",
    125,
    77,
    "Lead a team of designers shipping the next version of a shared component library.",
    "I’d bring my experience rolling out a shared library to designers and engineers.",
  ],
  [
    1,
    "Cloudflare",
    cloudflare,
    "Product Researcher",
    "Dallas, TX",
    "remote",
    790,
    87,
    "Study how teams onboard and help first-time users set up their sites.",
    "I’d love to make setup easier by watching where first-time users get stuck.",
  ],
  [
    2,
    "Vercel",
    vercel,
    "Design Engineer",
    "Remote",
    "remote",
    1,
    97,
    "Prototype developer tools and build accessible components in React for a global audience.",
    "I want to make essential deployment tools easy to use with a keyboard.",
  ],
];
export const roles = [
  ...jobs.map((job, index) => {
    const [remote, ageHours, description] = details[index];
    return { ...job, remote, ageHours, description };
  }),
  ...extra.map(
    ([source, company, logo, title, place, remote, ageHours, score, description, answer]) => ({
      ...jobs[source],
      company,
      logo,
      title,
      place,
      remote,
      ageHours,
      score,
      description,
      answer,
      source: "Company board",
      reason:
        "This team is looking for experience in " +
        jobs[source].focus.toLowerCase() +
        ". " +
        jobs[source].proof,
    }),
  ),
].map((job, index) => ({
  ...job,
  id: job.company.toLowerCase(),
  // One role uses the unchanged sample resume and a previously approved answer.
  profileOnly: job.company === "GitHub",
  rank: index + 1,
  location: job.place === "Remote" ? "United States" : job.place,
  url: null,
  saved: index === 0 || undefined,
  alert: job.source.startsWith("LinkedIn")
    ? { postingId: String(index + 1), seen: new Date().toISOString() }
    : undefined,
  fit: {
    score: job.score,
    band: job.score < 80 ? "suggest" : "queue",
    reason: "ok",
    stretch: false,
  },
  why: {
    title: job.score < 90 ? "partial" : "exact",
    levelMismatch: false,
    place: "ok",
    pay: "ok",
    mustHave: { matched: job.score < 90 ? 3 : 4, total: 4 },
    missing:
      job.score < 90
        ? [job.score < 80 ? "Managing direct reports" : "Enterprise software experience"]
        : [],
    dealbreaker: false,
  },
}));

export const role = (id) => roles.find((job) => job.id === id);
