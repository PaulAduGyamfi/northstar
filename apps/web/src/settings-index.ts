// The Settings index (NS-298 slice 2): every page that sets Northstar up, in plain words, in the
// order someone new would fill them in. Each link is a page in this app; the list is fixed here so
// a test can check every entry.

export type SettingsLink = { href: string; title: string; line: string };

export const SETTINGS_LINKS: SettingsLink[] = [
  {
    href: "/settings/contact",
    title: "Your contact details",
    line: "Your name, email and phone, for application forms.",
  },
  {
    href: "/settings/resume",
    title: "Your resume",
    line: "Add your resume so Northstar can fill in applications.",
  },
  {
    href: "/settings/jobs",
    title: "What jobs you want",
    line: "Job titles, places, pay and deal-breakers, so Northstar knows which jobs fit.",
  },
  {
    href: "/settings/search",
    title: "Fresh-job alerts",
    line: "Quiet hours, when Northstar holds new-job alerts until morning.",
  },
  {
    href: "/settings/accounts",
    title: "Accounts on job sites",
    line: "Accounts Northstar has made for you, and what it may agree to.",
  },
];
