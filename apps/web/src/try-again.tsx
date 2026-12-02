"use client";

// The way out of a page part that couldn't be read (NS-328 slice 4c): loads the page again, so a
// read that failed a moment ago gets a fresh chance. It changes nothing saved. A plain reload,
// not the router: it needs no hook, so it renders anywhere, tests included.
export function TryAgain({ reload = () => window.location.reload() }: { reload?: () => void }) {
  return (
    <button type="button" onClick={() => reload()}>
      Try again
    </button>
  );
}
