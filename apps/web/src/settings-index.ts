import { DOMAINS_HREF } from "./company-domains";

// The Settings index (NS-303): every Settings page, in two groups a first-time user can scan, each
// with one line on what it is for. A test checks every page under app/settings is listed once.

export type SettingsPage = { href: string; title: string; line: string };
export type SettingsGroup = { heading: string; pages: SettingsPage[] };

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    heading: "Your details",
    pages: [
      {
        href: "/settings/resume",
        title: "Your resume",
        line: "Northstar builds every application from it.",
      },
      {
        href: "/settings/cover-letter",
        title: "Your cover letter",
        line: "Your own letter, for job forms that ask for one.",
      },
      {
        href: "/settings/contact",
        title: "Your contact details",
        line: "Your name, email and phone, for application forms.",
      },
      {
        href: "/settings/thesis",
        title: "Your one-line summary",
        line: "One sentence on who you are, backed by lines from your resume.",
      },
      {
        href: "/settings/facts",
        title: "Your past jobs",
        line: "Each company, job title and dates, as your employer's records show them.",
      },
      {
        href: "/settings/work",
        title: "Work since your last job",
        line: "Projects and courses since then, for your resume and interviews.",
      },
      {
        href: "/settings/stories",
        title: "Your stories",
        line: "Short stories about your work, told in your own words.",
      },
      {
        href: "/settings/voice",
        title: "How you write",
        line: "A few things you wrote, so Northstar's drafts sound like you.",
      },
      {
        href: "/settings/jobs",
        title: "What jobs you want",
        line: "Job titles, places, pay and what rules a job out.",
      },
      {
        href: "/settings/answers",
        title: "Answers for application forms",
        line: "Whether you can work in a country, need a visa sponsor, and more.",
      },
    ],
  },
  {
    heading: "How Northstar works",
    pages: [
      {
        href: "/settings/features",
        title: "What Northstar does for you",
        line: "Choose what Northstar does for you, like getting applications ready.",
      },
      {
        href: "/settings/send-for-me",
        title: "Send applications for me",
        line: "Let strong matches go out without asking you first.",
      },
      {
        href: "/settings/google",
        title: "Gmail and Calendar",
        line: "Connect once, so Northstar reads job email and invites by itself.",
      },
      {
        href: "/settings/companies",
        title: "Companies to watch",
        line: "The companies Northstar checks for new jobs.",
      },
      {
        href: DOMAINS_HREF,
        title: "Company web addresses",
        line: "Each company's own web address, so Northstar can read its website and trust its email.",
      },
      {
        href: "/settings/search",
        title: "Fresh-job alerts",
        line: "When Northstar may tell you about a new job, and your time zone.",
      },
      {
        href: "/settings/accounts",
        title: "Job site accounts",
        line: "Accounts Northstar made for you on job sites, and the terms you agreed to.",
      },
    ],
  },
];
