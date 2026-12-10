import { type AtsAdapter, capture, shownText } from "./adapter.js";

// Ashby hosted job boards. Ashby's standard fields use `_systemfield_*` names; custom questions
// are field ids from the package's field map. The standard names are RECORDED (NS-142 slice 3,
// `test/recorded.ts`): `_systemfield_name`, `_systemfield_email` and the resume's id. Phone is not
// a system field there (the board asks it as its own question), so it comes from the field map.
// The confirmation's words are from the page Paul sent after applying by hand (2026-12-10).
const APPLICATION_PATH =
  /^\/[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/application\/?$/i;

// A URL's path, or none when it doesn't parse (no confirmation then).
const pathOf = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

export const ashby: AtsAdapter = {
  ats: "ashby",
  hosts: ["jobs.ashbyhq.com"],
  standardFields: (c) => ({
    _systemfield_name: `${c.firstName} ${c.lastName}`,
    _systemfield_email: c.email,
  }),
  // `/<org>/<posting uuid>[/application]`
  postingIdOf: capture(
    /^\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/application)?\/?$/i,
  ),
  resumeField: "_systemfield_resume",
  coverLetterField: null,
  // Ashby confirms in place on the posting's application page (the page Paul sent, NS-401 slice
  // 3), so the words count only there, never on a posting's overview that may quote them.
  isConfirmation: ({ url, visibleText }) =>
    APPLICATION_PATH.test(pathOf(url)) &&
    shownText(visibleText).includes("your application was successfully submitted"),
};
