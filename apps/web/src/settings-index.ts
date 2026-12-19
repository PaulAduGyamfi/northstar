import { DOMAINS_HREF } from "./company-domains";

// The directory lists every Settings page once. Browser and security controls live on
// Account itself and don't need their own routes.
export type SettingsPage = { href: string; title: string; line: string };
type SettingsGroup = { key: string; heading: string; pages: SettingsPage[] };

export const SETTINGS_GROUPS = [
  {
    key: "profile",
    heading: "Profile & documents",
    pages: [
      {
        href: "/settings/profile",
        title: "My profile",
        line: "Review setup, saved details and work stories.",
      },
      {
        href: "/settings/resume",
        title: "Resume and tailoring",
        line: "Upload a resume and choose whether to use it as is.",
      },
      {
        href: "/settings/contact",
        title: "Contact details",
        line: "Your name, email, phone and address.",
      },
      {
        href: "/settings/facts",
        title: "Work history",
        line: "Employers, job titles and dates for application forms.",
      },
      {
        href: "/settings/cover-letter",
        title: "Cover letter",
        line: "Your own letter for jobs that ask for one.",
      },
      {
        href: "/settings/network",
        title: "People you know",
        line: "People you know, so you can ask them to refer you.",
      },
      {
        href: "/settings/footprint",
        title: "Where recruiters can find you",
        line: "The profiles worth having, busiest first.",
      },
      {
        href: "/settings/thesis",
        title: "Professional summary",
        line: "One sentence about your work, backed by your resume.",
      },
      {
        href: "/settings/work",
        title: "Projects and courses",
        line: "Work you’ve done since your last job.",
      },
      {
        href: "/settings/stories",
        title: "Work stories",
        line: "Examples of your work in your own words.",
      },
      {
        href: "/settings/card",
        title: "Career DNA card",
        line: "A card of your strengths you can share by link.",
      },
      {
        href: "/settings/voice",
        title: "Writing style",
        line: "Samples that help drafts sound like you.",
      },
    ],
  },
  {
    key: "jobs",
    heading: "Job preferences",
    pages: [
      {
        href: "/settings/jobs",
        title: "Roles, locations and pay",
        line: "Choose what makes a good match and what rules a job out.",
      },
      {
        href: "/settings/companies",
        title: "Companies to watch",
        line: "Employers Northstar checks for new jobs.",
      },
    ],
  },
  {
    key: "answers",
    heading: "Application answers",
    pages: [
      {
        href: "/settings/answers",
        title: "Saved answers",
        line: "Work permits, visa sponsors and other form questions.",
      },
    ],
  },
  {
    key: "automation",
    heading: "Automation",
    pages: [
      {
        href: "/settings/features",
        title: "Tasks and daily limits",
        line: "Choose what Northstar does and how many applications it prepares.",
      },
      {
        href: "/settings/send-for-me",
        title: "Sending without asking",
        line: "Check when applications can go out without your approval.",
      },
    ],
  },
  {
    key: "connections",
    heading: "Connections",
    pages: [
      {
        href: "/settings/google",
        title: "Gmail and Calendar",
        line: "Manage access to your job email and interviews.",
      },
      {
        href: "/settings/accounts",
        title: "Job site accounts",
        line: "Accounts Northstar made for you and the terms you agreed to.",
      },
      {
        href: DOMAINS_HREF,
        title: "Company web addresses",
        line: "Choose which sites and email addresses to trust.",
      },
    ],
  },
  {
    key: "notifications",
    heading: "Notifications & display",
    pages: [
      {
        href: "/settings/search",
        title: "Job alerts and time zone",
        line: "When Northstar may tell you about new matches.",
      },
    ],
  },
  { key: "security", heading: "Security", pages: [] },
] satisfies SettingsGroup[];
