import { type AtsAdapter, capture, shownText } from "./adapter.js";

// Greenhouse hosted job boards. Standard field names are Greenhouse's own; custom questions
// (`question_<id>`) come from the package's field map. The field names were checked against a
// recorded form (NS-142 slice 2, `test/recorded.ts`): the current board has them as ids, with no
// name attribute. Since NS-316 the driver finds such a field by its id, and fills its react-select
// dropdowns. The confirmation markers are still hand-written: recording a confirmation page needs
// a submission (#794 item 8).
export const greenhouse: AtsAdapter = {
  ats: "greenhouse",
  hosts: ["boards.greenhouse.io", "job-boards.greenhouse.io"],
  standardFields: (c) => ({
    first_name: c.firstName,
    last_name: c.lastName,
    email: c.email,
    ...(c.phone === null ? {} : { phone: c.phone }),
  }),
  // `/<board>/jobs/<id>`
  postingIdOf: capture(/^\/[^/]+\/jobs\/(\d+)\/?$/),
  resumeField: "resume",
  coverLetterField: "cover_letter",
  // The confirmation page AND its message (NS-387), as SmartRecruiters' marker: the words alone
  // could be the employer's description or a form shown again after a failed submit, and either
  // would record a false "submitted". A real page that misses ends as a handoff Paul sees.
  isConfirmation: ({ url, visibleText }) =>
    new URL(url).pathname.endsWith("/confirmation") &&
    shownText(visibleText).includes("thank you for applying"),
};
