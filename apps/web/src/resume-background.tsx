"use client";

import { CheckCircle2, CircleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { watchMotion } from "./motion-visibility";
import {
  fileProblem,
  READING,
  resumeResultWords,
  resumeSaved,
  type ScanReview,
  SIGNED_OUT,
} from "./resume";
import { readResumeStatus, rememberedUpload, rememberUpload, startResume } from "./resume-task";

type Tone = "idle" | "working" | "review" | "success" | "error";
type Notice = { tone: Tone; message: string };
const idle: Notice = { tone: "idle", message: "" };
const working = (message: string): Notice => ({ tone: "working", message });
const processing = "Reading your resume in the background. You can keep using Northstar.";
const unknown = "Could not confirm the upload. Check your saved resume before adding it again.";

function useBackgroundUpload() {
  const router = useRouter();
  const [selected, setSelected] = useState<File | null>(null);
  const [scan, setScan] = useState<ScanReview>();
  const [reviewed, setReviewed] = useState(false);
  const [notice, setNotice] = useState<Notice>(idle);
  const [dismissed, setDismissed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [check, setCheck] = useState(0);
  const [task, setTask] = useState<string | null>(null);
  const [removingSaved, setRemovingSaved] = useState(false);
  const starting = useRef(false);
  const busy = notice.tone === "working" || task !== null;

  useEffect(() => {
    const id = rememberedUpload();
    if (id) {
      setNotice(working("Checking your resume upload…"));
      setTask(id);
    }
  }, []);

  useEffect(() => {
    if (!task) return;
    // A manual request resets the backoff after a long disconnect.
    if (check > 0) setNotice(working("Checking your resume upload…"));
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    // A network outage should not require a click once the browser reconnects.
    const reconnect = () => setCheck((n) => n + 1);
    function finish(result: Notice) {
      rememberUpload(null);
      setTask(null);
      setNotice(result);
      setRefresh((n) => n + 1);
      if (result.tone === "success") {
        setSelected(null);
        setScan(undefined);
        setReviewed(false);
        router.refresh();
        window.dispatchEvent(new Event("ns:changed"));
      }
    }
    async function poll(id: string) {
      try {
        const response = await readResumeStatus(id);
        if (stopped) return;
        if (response.state === "done") {
          finish({
            tone: resumeSaved(200, response.result) ? "success" : "error",
            message: resumeResultWords(200, response.result),
          });
          return;
        }
        if (response.state === "failed") {
          finish({
            tone: "error",
            message: resumeResultWords(response.status, null, response.error),
          });
          return;
        }
        if (response.state === "missing") {
          if (response.status === 401) {
            setSelected(null);
            setScan(undefined);
            setReviewed(false);
            finish({ tone: "error", message: SIGNED_OUT });
            return;
          }
          // A reload can beat the original POST to the local API.
          if (++failures >= 3) {
            finish({ tone: "error", message: unknown });
            return;
          }
        } else {
          failures = 0;
          setNotice(working(processing));
        }
      } catch {
        if (stopped) return;
        failures++;
        if (failures >= 4) {
          window.addEventListener("online", reconnect, { once: true });
          setNotice({
            tone: "error",
            message: "Could not reach Northstar. Your resume may still be processing.",
          });
          return;
        }
        setNotice(working("Waiting to hear back about your resume. We’ll check again."));
      }
      timer = setTimeout(() => void poll(id), Math.min(15000, 1500 * 2 ** Math.min(failures, 4)));
    }
    void poll(task);
    return () => {
      stopped = true;
      window.removeEventListener("online", reconnect);
      clearTimeout(timer);
    };
  }, [task, router, check]);

  function select(file: File | null) {
    if (busy || starting.current || removingSaved) return;
    setSelected(file);
    setScan(undefined);
    setReviewed(false);
    setDismissed(false);
    setNotice(idle);
  }

  async function send() {
    if (scan && (!scan.confirmed || scan.text.trim().length < 40)) return;
    if (!selected || busy || starting.current || removingSaved) return;
    setDismissed(false);
    const problem = fileProblem(selected);
    if (problem) {
      setNotice({ tone: "error", message: problem });
      return;
    }
    starting.current = true;
    setNotice(working(READING));
    try {
      const result = await startResume(
        selected,
        reviewed,
        (words) => setNotice(working(words)),
        scan,
      );
      if (result.state === "poll") {
        setNotice(working("Checking your resume upload…"));
        setTask(result.id);
      } else if (result.state === "signedOut") {
        setReviewed(false);
        setSelected(null);
        setScan(undefined);
        setNotice({ tone: "error", message: SIGNED_OUT });
      } else {
        if (result.state === "review") {
          setReviewed(true);
          setScan(result.scan);
        }
        setNotice({ tone: result.state, message: result.message });
      }
    } catch {
      setNotice({ tone: "error", message: "Could not read or check your file. Try again." });
    } finally {
      starting.current = false;
    }
  }
  return {
    selected,
    scan,
    setScan,
    select,
    send,
    busy,
    notice,
    refresh,
    removingSaved,
    setRemovingSaved,
    dismissed,
    dismiss: () => setDismissed(true),
    checkAgain: () => setCheck((n) => n + 1),
  };
}

const Upload = createContext<ReturnType<typeof useBackgroundUpload> | null>(null);

// The layout outlives individual settings pages, including during the initial file check.
export function ResumeUploadProvider({ children }: { children: ReactNode }) {
  const upload = useBackgroundUpload();
  return <Upload.Provider value={upload}>{children}</Upload.Provider>;
}

export function useResumeUpload() {
  const upload = useContext(Upload);
  if (!upload) throw new Error("Missing upload provider");
  return upload;
}

export function ResumeUploadStatus({ onResumePage = false }: { onResumePage?: boolean }) {
  const upload = useContext(Upload);
  if (!upload || upload.dismissed || upload.notice.tone === "idle") return null;
  const { notice, dismiss } = upload;
  const busy = notice.tone === "working";
  const success = notice.tone === "success";
  const title = success
    ? "Resume saved"
    : notice.tone === "review"
      ? "Resume needs review"
      : busy
        ? "Resume upload"
        : "Resume upload needs attention";
  return (
    <div className="resume-notice" data-state={notice.tone}>
      {busy ? (
        <span ref={watchMotion} className="progress-spinner" aria-hidden="true" />
      ) : success ? (
        <CheckCircle2 size={20} aria-hidden="true" />
      ) : (
        <CircleAlert size={20} aria-hidden="true" />
      )}
      <div role="status" aria-live="polite">
        <strong>{title}</strong>
        {busy || success || upload.busy ? <span>{notice.message}</span> : null}
      </div>
      {!onResumePage && (
        <Link href="/settings/resume">
          {notice.tone === "review" ? "Review file" : "View resume"}
        </Link>
      )}
      {upload.busy && !busy && (
        <button type="button" onClick={upload.checkAgain}>
          Check again
        </button>
      )}
      {(success || (notice.tone === "error" && !upload.busy)) && (
        <button
          type="button"
          className="dismiss-resume"
          aria-label="Dismiss resume update"
          onClick={dismiss}
        >
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
