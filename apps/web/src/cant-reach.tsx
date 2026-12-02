import { TryAgain } from "./try-again";

// What every page says when Northstar's server doesn't answer (NS-292 slice 3): one sentence, in
// plain words, saying what to do. Pages show it and nothing else of Paul's data (web.md).
export const CANT_REACH =
  "Northstar can't be reached right now. Make sure it's running, then try again.";

// Said under every part that couldn't be read (NS-328 slice 4c): reading failed, nothing changed.
export const NOTHING_LOST = "Nothing is lost.";

// "<what> can't be read right now", then a calm note: what didn't happen because of it.
export function unreadableLine(what: string, note: string = NOTHING_LOST): string {
  return `${what} can't be read right now. ${note}`;
}

export function CantReach() {
  return (
    <div role="status">
      <p className="muted">{CANT_REACH}</p>
      <p>
        <TryAgain />
      </p>
    </div>
  );
}

// A part of a page that couldn't be read: never a dead end (NS-328, #574). It says nothing is
// lost and offers Try again; when Northstar didn't answer at all it says the shared line instead.
export function Unreadable({
  what,
  unreachable = false,
  note,
}: {
  what: string;
  unreachable?: boolean;
  note?: string;
}) {
  return (
    <div role="status">
      <p className="muted">{unreachable ? CANT_REACH : unreadableLine(what, note)}</p>
      <p>
        <TryAgain />
      </p>
    </div>
  );
}
