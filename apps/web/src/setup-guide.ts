// The setup guide's sections a page may send Paul to (NS-307): each is a heading in
// docs/runbooks/beta.md, which setup-guide.test.ts checks. A page never writes "the setup guide"
// by hand: it names the section through `inGuide`, so a pointer can't point at nothing.
export const GUIDE_SECTIONS = {
  inbox: "Check your inbox",
  drafts: "Put approved replies in Gmail drafts",
  calendar: "Check your calendar for interviews",
  skills: "Add the skills you're building",
  notifications: "Turn on notifications",
  turningOn: "Turning things on",
  stuck: "When something gets stuck",
} as const;
export type GuideSection = keyof typeof GUIDE_SECTIONS;

// `"Check your inbox" in the setup guide`: how a page names a section.
export const inGuide = (section: GuideSection): string =>
  `"${GUIDE_SECTIONS[section]}" in the setup guide`;
