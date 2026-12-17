import { z } from "zod";

// "Use my plain email on applications" (NS-479): the words for the card on Your details. Off
// (the default), each application gets its own tagged address, which tells Northstar which job an
// email is about. On, forms get the address as you saved it.

export const PlainEmailBody = z.object({ on: z.boolean() });

export const PLAIN_EMAIL_WORDS = {
  title: "Use my plain email on applications",
  on: "On. Forms get your email exactly as you saved it.",
  off: "Off. Each application gets its own version of your email.",
  what: "Northstar adds a short tag to your email for each job. Mail to that address still reaches you.",
  loses:
    "The tag tells Northstar which job an email is about. Without it, Northstar matches by thread or the company's own web address.",
  more: "So some emails may wait for you to link them in the Inbox.",
  status:
    "An email from a job site's shared address can't move an application by itself. A thank-you email can't settle an application that may have gone out.",
  when: "This applies to applications Northstar prepares from now on.",
  accounts: "Accounts Northstar makes on job sites keep their own tagged address.",
  turnOn: "Use my plain email",
  turnOff: "Use a tagged email",
} as const;

// What a save's answer means, in words.
export function plainEmailSaveWords(status: number): string {
  if (status === 200) return "Saved.";
  if (status === 401) return "You are signed out. Sign in, then try again.";
  return "That did not save. Try again in a moment.";
}
