// What every page says when Northstar's server doesn't answer (NS-292 slice 3): one sentence, in
// plain words, saying what to do. Pages show it and nothing else of Paul's data (web.md).
export const CANT_REACH =
  "Northstar can't be reached right now. Make sure it's running, then reload this page.";

export function CantReach() {
  return (
    <p className="muted" role="status">
      {CANT_REACH}
    </p>
  );
}
