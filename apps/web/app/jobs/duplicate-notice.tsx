import { type JobRow, SEE_THAT_APPLICATION } from "../../src/jobs";
import { NotSameButton } from "./not-same-button";

export function DuplicateNotice({ match, label }: { match: JobRow["duplicate"]; label: string }) {
  if (!match) return null;
  return (
    <div>
      <p className="muted">
        {match.words} <a href={match.link}>{SEE_THAT_APPLICATION}</a>
      </p>
      {match.suggestionId && (
        <NotSameButton key={match.suggestionId} suggestionId={match.suggestionId} label={label} />
      )}
    </div>
  );
}
