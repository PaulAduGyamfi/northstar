import { AppShell } from "../src/app-shell";

// Shown while a page waits for Northstar's server (NS-292 slice 3, UX-010/015): the nav at once,
// then the page's shape in grey (NS-340: skeletons, never a spinner that implies something is
// wrong), with the one calm line for a screen reader.
export default function Loading() {
  return (
    <AppShell current="">
      <div className="card" aria-busy="true">
        <p className="visually-hidden" role="status">
          Getting your page ready…
        </p>
        <span className="skeleton skeleton-line" data-size="title" />
        <span className="skeleton skeleton-line" />
        <span className="skeleton skeleton-line" data-size="short" />
        <span className="skeleton skeleton-block" />
      </div>
    </AppShell>
  );
}
