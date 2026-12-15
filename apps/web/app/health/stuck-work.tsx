"use client";

import { AlertCircle, Ban, Hand, type LucideIcon, RotateCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import {
  ACTION_LABELS,
  DEAD_LETTER_ACTIONS,
  type DeadLetterAction,
  type DeadLetterItem,
  letterApplication,
  letterFix,
  letterLine,
  letterTarget,
  nextStep,
  resolveMessage,
} from "../../src/dead-letters";
import { whenFull } from "../../src/feed-cards";
import { JobGrade } from "../../src/job-grade";
import { REACH_FAILED } from "../../src/plain-words";
import { Monogram } from "../../src/ui";

const ACTION_ICONS: Record<DeadLetterAction, LucideIcon> = {
  retry: RotateCw,
  skip: Ban,
  hand_off: Hand,
};

// Stuck work (NS-215, RES-007): each open dead letter with Try again, Stop trying and I'll do it
// myself icon actions (named so since NS-328). The API records the resolution as Paul's; the page
// says what happens next, then reloads the list.
export function StuckWork({
  items,
  card = false,
  hideWhenEmpty = false,
  className,
}: {
  items: DeadLetterItem[];
  card?: boolean;
  hideWhenEmpty?: boolean;
  className?: string;
}) {
  const router = useRouter();
  // The browser's clock, set once it runs, so the server never words a time (web.md).
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function resolve(item: DeadLetterItem, action: DeadLetterAction) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch("/api/dead-letters/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deadLetterId: item.deadLetterId, action }),
      });
      if (!res.ok) {
        const reply: unknown = await res.json().catch(() => null);
        const code = (reply as { error?: unknown } | null)?.error;
        if (code === "already_resolved") {
          setMessage(resolveMessage(code));
          router.refresh();
        } else {
          setError(resolveMessage(code));
        }
        return;
      }
      setMessage(nextStep(item.kind, action));
      router.refresh();
    } catch (caught) {
      setError(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (hideWhenEmpty && items.length === 0 && !message && !error) return null;

  const content = (
    <>
      {message ? (
        <p className="muted" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="muted">Nothing is stuck.</p>
      ) : (
        <>
          <div className="stuck-legend" aria-hidden="true">
            {DEAD_LETTER_ACTIONS.map((action) => {
              const Icon = ACTION_ICONS[action];
              return (
                <span key={action} className="stuck-legend-item">
                  <Icon size={14} strokeWidth={1.9} />
                  {ACTION_LABELS[action]}
                </span>
              );
            })}
          </div>
          <ul className="stuck-list" aria-label="Needs your attention">
            {items.map((item) => {
              const line = letterLine(item);
              const fix = letterFix(item.kind);
              const app = letterApplication(item);
              const target = letterTarget(item);
              const fixHref = app?.href ?? fix?.href ?? null;
              const fixLabel = app ? "Open the application" : (fix?.label ?? null);
              const actionTarget = target ? target.title : line.what;
              return (
                <li key={item.deadLetterId} className="stuck-item">
                  <div className="stuck-lead">
                    {app ? (
                      <Monogram name={app.company} size="md" />
                    ) : (
                      <span className="stuck-mark" aria-hidden="true">
                        <AlertCircle size={19} strokeWidth={1.8} />
                      </span>
                    )}
                  </div>
                  <div className="stuck-body">
                    {app ? (
                      <>
                        <div className="stuck-head">
                          <Link href={app.href} className="stuck-title">
                            {app.jobTitle}
                          </Link>
                          <span className="stuck-company">{app.company}</span>
                          <JobGrade
                            score={item.application?.fit?.score}
                            band={item.application?.fit?.band}
                          />
                        </div>
                        <p className="stuck-what">{line.what}</p>
                      </>
                    ) : (
                      <div className="stuck-head">
                        <span className="stuck-title">{line.what}</span>
                      </div>
                    )}
                    <p className="stuck-why">{line.why}</p>
                    <div className="stuck-meta">
                      {/* When, in words, worked out in the browser only (web.md). */}
                      {now ? (
                        <span className="stuck-when">{whenFull(item.deadAt, now)}</span>
                      ) : null}
                      {/* Its own step forward (NS-420), beside the timestamp. */}
                      {fixHref && fixLabel ? (
                        <Link className="link-arrow stuck-fix" href={fixHref}>
                          {fixLabel}
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  <div className="stuck-actions">
                    {DEAD_LETTER_ACTIONS.map((action) => {
                      const Icon = ACTION_ICONS[action];
                      return (
                        <button
                          key={action}
                          type="button"
                          className={`stuck-icon stuck-icon-${action}`}
                          disabled={busy}
                          aria-label={`${ACTION_LABELS[action]}: ${actionTarget}`}
                          title={ACTION_LABELS[action]}
                          onClick={() => void resolve(item, action)}
                        >
                          <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );

  if (!card) return content;

  return (
    <div className={className ? `card ${className}` : "card"} id="needs-your-attention">
      <h2>Needs your attention</h2>
      <p className="muted">
        Things Northstar tried several times and couldn't finish. Stopping deletes nothing, but
        Northstar won't try it again.
      </p>
      {content}
    </div>
  );
}
