import { AppShell } from "../src/app-shell";

import { LoadingWire } from "../src/loading-wire";
export default function Loading() {
  return (
    <AppShell current="">
      <div className="card" aria-busy="true">
        <p className="visually-hidden" role="status">
          Getting your page ready…
        </p>
        <LoadingWire />
      </div>
    </AppShell>
  );
}
