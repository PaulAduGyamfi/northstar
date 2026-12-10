"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  answerWords,
  type DomainSuggestion,
  suggestionQuestion,
  suggestionSource,
} from "../../../src/company-domains";
import { PillLink } from "../../../src/ui";

const REACH = "Couldn't reach Northstar. Nothing changed.";

// The addresses Northstar suggests (NS-404 slice 2), each with Yes and No, under the heading the
// page passes in. An answer goes only through the API's session endpoint, which takes only an
// open suggestion; Yes saves it as Paul's own address. A page renders this whenever the list
// could be read, even empty: then it shows nothing, but it stays mounted, so after the last answer
// (the page refreshes and the list empties) its message still says what happened.
export function SuggestionSection({
  suggestions,
  more,
  className,
  id,
  labelledBy,
  children,
}: {
  suggestions: readonly DomainSuggestion[];
  // Where the rest are, when this shows only some.
  more: { href: string; label: string } | null;
  className: string;
  id?: string;
  labelledBy: string;
  // The heading and any intro, from the page.
  children: ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function reply(s: DomainSuggestion, answer: "yes" | "no") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/domains/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId: s.companyId, domain: s.domain, answer }),
      });
      const body: unknown = await res.json().catch(() => ({}));
      setMessage(answerWords(answer, res.status, body));
      if (res.ok) router.refresh();
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH);
    } finally {
      setBusy(false);
    }
  }

  if (suggestions.length === 0 && message === null) return null;
  return (
    <section className={className} id={id} aria-labelledby={labelledBy}>
      {children}
      {suggestions.length > 0 ? (
        <ul className="status-list">
          {suggestions.map((s) => (
            <li key={`${s.companyId} ${s.domain}`}>
              <span>
                <strong>{suggestionQuestion(s)}</strong>
                <span className="muted block">{suggestionSource(s)}</span>
              </span>
              <span>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  aria-label={`Yes, ${s.domain} is the company's address`}
                  onClick={() => void reply(s, "yes")}
                >
                  Yes
                </button>{" "}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  aria-label={`No, ${s.domain} isn't the company's address`}
                  onClick={() => void reply(s, "no")}
                >
                  No
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {more !== null && suggestions.length > 0 ? (
        <PillLink href={more.href}>{more.label}</PillLink>
      ) : null}
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
