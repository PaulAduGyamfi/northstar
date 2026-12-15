// Paul's queue actions (NS-405 slice 2; Paul: "remove it from the queue, or kind of just say I
// like it and keep it in the queue"), as plain code: when they show and the words they answer
// with. They go only through the API's `POST /applications/remove` and `/applications/keep`.

// The statuses an application is still in the queue in: not yet sent (queued, being prepared,
// or waiting for Paul's OK). A copy of packages/domain's `IN_QUEUE`, held equal by
// `queue-actions-parity.test.ts`.
export const IN_QUEUE: ReadonlySet<string> = new Set([
  "queued",
  "package_ready",
  "awaiting_approval",
]);
export const inQueue = (status: string): boolean => IN_QUEUE.has(status);

// The star only changes the order Northstar prepares applications in, so it shows only before
// one is ready for Paul's OK.
export const mayStar = (status: string): boolean =>
  status === "queued" || status === "package_ready";

export const KEEP_BUTTON = "Star it";
export const UNKEEP_BUTTON = "Take the star off";
export const KEPT_LINE = "Starred: Northstar works on it first.";
export const REMOVE_BUTTON = "Remove from queue";
export const REMOVE_ASK =
  "Remove this job from your queue? Northstar won't prepare or send this application.";
export const REMOVE_YES = "Yes, remove it";
export const REMOVE_NO = "Not now";

// The answer to "Remove from queue", from the API's result or error code.
export function removeWords(code: unknown): string {
  switch (code) {
    case "removed":
      return "Removed. Northstar won't prepare or send this application.";
    case "not_in_queue":
      return "It already moved on, so it can't be removed here.";
    case "not_found":
      return "This application doesn't exist any more.";
    default:
      return "Couldn't remove it right now. Try again in a minute.";
  }
}

// "Put it back" (NS-417, #993: Paul chose "Put it back any time"): a job he removed goes back in
// his queue, through the API's `POST /applications/put-back`, and Northstar prepares it again.
export const PUT_BACK_BUTTON = "Put it back";
export const REMOVED_LINE = "You removed this job from your queue.";

// The answer to "Put it back", from the API's result or error code.
export function putBackWords(code: unknown): string {
  switch (code) {
    case "put_back":
      return "Back in your queue. Northstar will prepare it again.";
    case "linked_application":
      return "This role already has a linked application. Check Applications for its progress.";
    case "not_removed":
      return "It can't be put back. Something else happened to it since.";
    case "posting_closed":
      return "Its job posting has closed, so it can't go back in your queue.";
    case "not_found":
      return "This application doesn't exist any more.";
    default:
      return "Couldn't put it back right now. Try again in a minute.";
  }
}

// The answer to a star, from the API's answer: true or false for the new state, else a code.
export function keepWords(code: unknown): string {
  switch (code) {
    case true:
      return "Starred. Northstar will work on it first.";
    case false:
      return "Star taken off.";
    case "not_in_queue":
      return "It already moved on, so it can't be starred here.";
    case "not_found":
      return "This application doesn't exist any more.";
    default:
      return "Couldn't change the star right now. Try again in a minute.";
  }
}
