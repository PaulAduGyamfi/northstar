import Link from "next/link";
import type { ReactNode } from "react";

// The obsidian pieces (NS-366, issue 746): Paul's rows, monograms, status pills, section headers
// and pill buttons, drawn with Tailwind on the tokens in globals.css (no other colors or sizes
// exist in its theme, app/tailwind.css). Every screen of the redesign builds from these.

// Where an application stands, as Paul's colors: sent or active (green), being sent (green, with
// a pulse, as its Live dot; Paul, 2026-12-09), in the queue (cyan, with a pulse), needs you
// (amber) and closed (grey). A tone is never shown
// alone: the pill always carries words (web.md, a status in words as well as color).
export type Tone = "sent" | "sending" | "queue" | "needs" | "closed";

const PILL_COLORS: Record<Tone, string> = {
  sent: "text-sent bg-sent-wash",
  sending: "text-sent bg-sent-wash",
  queue: "text-queue bg-queue-wash",
  needs: "text-needs bg-needs-wash",
  closed: "text-closed bg-closed-wash",
};

export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      // `.status-label` gives the pill its shape and dot; these set its size and Paul's colors.
      className={["status-pill status-label text-meta font-medium", PILL_COLORS[tone]].join(" ")}
      data-tone={tone}
    >
      {/* `.status-label` draws a dot of the pill's color before the words; a queued one pulses
          (motion only in globals.css's no-preference block). */}
      {children}
    </span>
  );
}

// The first letter of a company's name, for its round mark. A name with no letter or digit gets
// a dot, never a made-up letter.
export function monogramLetter(name: string): string {
  const first = [...name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch));
  return first ? first.toLocaleUpperCase("en") : "·";
}

// A row's mark is 40px (Paul's spec); the drawer's is 56px.
const MONOGRAM_SIZES = { md: "size-10 text-row", lg: "size-14 text-head" } as const;

// A company's round mark: its first letter on a raised circle. Decoration only: the company's
// name is always written beside it, so screen readers skip the mark.
export function Monogram({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return (
    <span
      className={[
        "monogram inline-grid shrink-0 place-items-center rounded-full bg-raised text-ink font-semibold",
        MONOGRAM_SIZES[size],
      ].join(" ")}
      aria-hidden="true"
    >
      {monogramLetter(name)}
    </span>
  );
}

// A section's header: 22px, 600, tight tracking (Paul's spec), as an h2.
export function SectionHeader({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className="section-header text-head font-semibold tracking-[-0.02em] text-ink">
      {children}
    </h2>
  );
}

// One row of a list (Paul's prototype): a round mark on the left, a title over a subtitle, and
// whatever sits on the right (a pill over a time), on the canvas itself. The hairline under a row
// starts at its words, not under the mark, and the last row has none (`.list-row-body`,
// workspace.css). Titles and subtitles may come from job postings: text, never HTML.
export function ListRow({
  lead,
  title,
  subtitle,
  trailing,
}: {
  lead?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="list-row flex min-w-0 items-center gap-4">
      {lead}
      <div className="list-row-body flex min-w-0 flex-1 items-start gap-3 border-b border-hairline py-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 line-clamp-2 break-words text-row font-semibold text-ink">{title}</p>
          {subtitle ? (
            <p className="m-0 line-clamp-2 break-words text-sub text-muted">{subtitle}</p>
          ) : null}
        </div>
        {trailing ? (
          <div className="flex shrink-0 flex-col items-end gap-1 text-meta text-muted">
            {trailing}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// A list of rows, straight on the canvas.
export function RowList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="row-list m-0 list-none p-0" aria-label={label}>
      {children}
    </ul>
  );
}

// A full-width pill link: "See all your jobs", "Show more". A tap tall, on the track color.
export function PillLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="pill-link flex min-h-(--tap) w-full items-center justify-center rounded-full border border-hairline bg-track px-4 text-sub font-medium text-ink no-underline hover:bg-hover"
    >
      {children}
    </Link>
  );
}
