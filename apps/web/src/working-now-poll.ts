import { ApplicationsBody, type ApplicationView, cardTitle } from "./pipeline";
import { type WorkingItem, workingNow } from "./progress";

// One tick of a poll of GET /applications (NS-318 slice 2b; shared by Activity and the Live view
// since NS-366), as plain code over ports so its rules are tested without a browser: nothing
// asked while the tab is hidden or a request is still out (so an older answer can't land over a
// newer one), a 401 stops asking for good, and a failed or malformed answer keeps what's shown.
export type ApplicationsPollPorts = {
  fetch: (path: string) => Promise<Response>;
  // What it asks for: the page's own filters, which the API applies (NS-207; web.md). Default:
  // every application.
  path?: string;
  hidden: () => boolean;
  show: (items: ApplicationView[]) => void;
  // Called once on a 401: the page stops its timer.
  signedOut: () => void;
};

export function applicationsPoller(ports: ApplicationsPollPorts) {
  let stopped = false;
  let inFlight = false;
  const tick = async () => {
    if (stopped || inFlight || ports.hidden()) return;
    inFlight = true;
    try {
      const res = await ports.fetch(ports.path ?? "/api/applications");
      if (stopped) return;
      if (res.status === 401) {
        stopped = true;
        ports.signedOut();
        return;
      }
      if (!res.ok) return;
      const body = ApplicationsBody.safeParse(await res.json());
      if (body.success && !stopped) ports.show(body.data.items);
    } catch {
      // The server is briefly unreachable: keep what's shown, try again next tick.
    } finally {
      inFlight = false;
    }
  };
  return {
    tick,
    stop: () => {
      stopped = true;
    },
  };
}

// "Working on now" (NS-318 slice 2b): the same poll, showing only what Northstar is moving.
export type PollPorts = Omit<ApplicationsPollPorts, "show"> & {
  show: (items: WorkingItem[]) => void;
};

export function workingNowPoller(ports: PollPorts) {
  return applicationsPoller({
    ...ports,
    show: (items) => ports.show(workingNow(items.map((a) => ({ ...a, title: cardTitle(a) })))),
  });
}
