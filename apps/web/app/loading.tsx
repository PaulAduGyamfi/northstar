import { AppShell } from "../src/app-shell";

// Shown while a page waits for Northstar's server (NS-292 slice 3, UX-010/015): the nav at once,
// then a calm line, never a spinner that implies something is wrong.
export default function Loading() {
  return (
    <AppShell current="">
      <div className="card" aria-busy="true">
        <p className="muted" role="status">
          Getting your page ready…
        </p>
      </div>
    </AppShell>
  );
}
