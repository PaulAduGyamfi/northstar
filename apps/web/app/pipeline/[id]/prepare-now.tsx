"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import { RetryLabel } from "../../../src/loading-wire";
import { prepareNowResult } from "../../../src/pipeline";
import { RefreshWhileWorking } from "../../refresh-while-working";

import { ByHandActions } from "./by-hand-actions";
export function PrepareNow({
  applicationId,
  answersOnPage,
  missingForm,
  allowManual = false,
  posting,
}: {
  applicationId: string;
  answersOnPage?: boolean;
  missingForm: boolean;
  allowManual?: boolean;
  posting: string | null;
}) {
  const router = useRouter();
  const [manual, setManual] = useState(false);
  const [state, setState] = useState<
    "idle" | "starting" | "unchanged" | "timeout" | ReturnType<typeof prepareNowResult>
  >("idle");
  const phase = state === "starting" ? "starting" : state === "started" ? "checking" : null;
  const busy = phase !== null;

  // The saved stop stays visible until the next update. The same stop can recur
  // without a new event, so never leave a successful start spinning indefinitely.
  useEffect(() => {
    if (state !== "started") return;
    const timer = setTimeout(() => setState("unchanged"), 30_000);
    return () => clearTimeout(timer);
  }, [state]);

  async function start() {
    if (busy) return;
    setState("starting");
    try {
      const res = await apiFetch("/api/applications/prepare-now", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId }),
      });
      const result = prepareNowResult(res.status, await res.json().catch(() => null));
      setState(result);
      // A job may have moved out of the queue since this page opened.
      if (result !== "signed_out") router.refresh();
    } catch (error) {
      setState(isTimeout(error) ? "timeout" : "unknown");
    }
  }

  return (
    <section className="needs-box">
      {missingForm ? (
        <>
          <h2>Check the job posting</h2>
          <p className="m-0">
            {posting
              ? "Look for an Apply button."
              : "Check the company’s careers page for this job."}{" "}
            {allowManual
              ? "If this post is closed, remove this job from your queue first. If you find the form, you can apply by hand."
              : "If you apply yourself, remove this job from your queue first to avoid sending it twice."}
          </p>
        </>
      ) : (
        <>
          <h2>Ready to try again?</h2>
          <p className="m-0">
            {answersOnPage
              ? "Use this if Northstar did not pick up your saved answers."
              : "Save your missing details, then try again when your answers are ready."}
          </p>
        </>
      )}
      <div className="preview-actions">
        {posting && (
          <a className="primary gap-2" href={posting} target="_blank" rel="noopener noreferrer">
            Open the job posting{" "}
            <ArrowUpRight className="hidden sm:block" size={16} aria-hidden="true" />
          </a>
        )}
        <button
          type="button"
          className={posting ? "secondary" : "primary"}
          aria-busy={busy}
          disabled={busy || manual}
          onClick={() => void start()}
        >
          <RetryLabel phase={phase}>Try again now</RetryLabel>
        </button>
      </div>
      {allowManual && !manual && (
        <button className="secondary" type="button" disabled={busy} onClick={() => setManual(true)}>
          I found the form. Apply by hand
        </button>
      )}
      {allowManual && manual && <ByHandActions applicationId={applicationId} />}
      <div role="status">
        {state === "starting" && <span className="visually-hidden">Starting the retry…</span>}
        {state === "started" && (
          <>
            Northstar picked up your request. This page will check for updates.
            <RefreshWhileWorking />
          </>
        )}
        {state === "unchanged" && (
          <>
            No change yet. <Link href="/health">Check Status</Link>
          </>
        )}
        {state === "not_started" && (
          <>
            Preparing applications is off.{" "}
            <Link href="/settings/features">Turn on preparing applications</Link>
          </>
        )}
        {state === "not_running" && (
          <>
            The part of Northstar that prepares applications isn’t running.{" "}
            <Link href="/health">Check Status</Link>
          </>
        )}
        {state === "unknown" && (
          <>
            Northstar couldn’t confirm that the retry started.{" "}
            <Link href="/health">Check Status</Link>
          </>
        )}
        {state === "timeout" && TIMED_OUT_MESSAGE}
        {state === "signed_out" && <Link href="/sign-in">Sign in to try again</Link>}
      </div>
    </section>
  );
}
