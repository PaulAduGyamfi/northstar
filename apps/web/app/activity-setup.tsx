"use client";

import { ArrowRight, Check, ChevronRight, NotebookPen, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { AnswersBody, MAIN_QUESTIONS } from "../src/answers";
import { apiFetch } from "../src/client-fetch";
import { ContactBody } from "../src/contact-settings";
import { JobPreferencesBody } from "../src/job-settings";
import type { SetupView } from "../src/setup";
import {
  COMMON_QUESTIONS,
  firstStep,
  type GuideStep,
  missingSteps,
  nextStep,
  PROFILE_STEPS,
  type ProfileStep,
  SETUP_LATER,
} from "../src/setup-flow";
import styles from "./activity-setup.module.css";
import { AnswersForm } from "./settings/answers/answer-form";
import { ContactForm } from "./settings/contact/contact-form";
import { JobForm } from "./settings/jobs/job-form";
import profile from "./settings/profile-settings.module.css";
import { ResumeUpload } from "./settings/resume/resume-upload";
import { StoryHelper } from "./settings/stories/story-helper";

const names = {
  resume: "Resume",
  contact: "Contact details",
  preferences: "Job preferences",
  factualAnswers: "Work eligibility",
  story: "A work story",
};

const shortNames = {
  resume: "Resume",
  contact: "Contact",
  preferences: "Jobs",
  factualAnswers: "Work",
  story: "Story",
};

const headings = {
  resume: "Start with your resume",
  contact: "How can employers reach you?",
  preferences: "What jobs should I look for?",
  factualAnswers: "Where can you work?",
  story: "Turn a project into a short answer",
};

// Read only the step the person opens. Never save blank defaults over an unreadable profile.
function SavedValues<T>({
  path,
  schema,
  children,
}: {
  path: string;
  schema: z.ZodType<T>;
  children: (data: T) => ReactNode;
}) {
  const [read, setRead] = useState<{ data: T } | "error" | "loading">("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await apiFetch(`/api${path}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("unavailable");
        const data = schema.parse(await response.json());
        if (!controller.signal.aborted) setRead({ data });
      } catch {
        if (!controller.signal.aborted) setRead("error");
      }
    }
    if (retry > 0) setRead("loading");
    void load();
    return () => controller.abort();
  }, [path, schema, retry]);
  if (read === "loading") return <p role="status">Checking your saved details…</p>;
  if (read === "error")
    return (
      <div role="alert">
        <p>Northstar couldn’t load your saved details. You can try again or come back later.</p>
        <button type="button" onClick={() => setRetry((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  return children(read.data);
}

function ProfileForm({
  step,
  facts,
  onSaved,
}: {
  step: ProfileStep;
  facts: SetupView;
  onSaved: () => void;
}) {
  // A successful upload can refresh Activity before its callback runs. Keep the uploader
  // mounted through that refresh, but never invite a replacement on an already-saved step.
  const hadResume = useRef(facts.resume);
  switch (step) {
    case "resume":
      if (hadResume.current && facts.resume)
        return (
          <p>
            Your resume is saved. <Link href="/settings/resume">Review or replace it</Link>
          </p>
        );
      if (!facts.claudeKey)
        return (
          <p>
            Northstar needs your Claude key to read a resume.{" "}
            <Link href="#get-started">See how to add it</Link>, or start with your details.
          </p>
        );
      return (
        <div className={`${profile.panel} ${profile.resume}`}>
          <p>
            Northstar sends the text to Claude to build your profile. Your PDF or Word file stays on
            this computer, including hidden details. Choose a copy you’d share with an employer.
          </p>
          <ResumeUpload onSaved={onSaved} />
        </div>
      );
    case "contact":
      return (
        <div className={`${profile.panel} ${profile.contact}`}>
          <p>Include a phone number to save a step on forms that ask for it.</p>
          <SavedValues path="/settings/contact" schema={ContactBody}>
            {({ contact, suggestion }) => (
              <ContactForm contact={contact} suggestion={suggestion} onSaved={onSaved} />
            )}
          </SavedValues>
        </div>
      );
    case "preferences":
      return (
        <>
          <p>
            Start with one job title. You can set pay and other filters later in{" "}
            <Link href="/settings/jobs">job preferences</Link>.
          </p>
          <SavedValues path="/settings/jobs" schema={JobPreferencesBody}>
            {({ values }) => <JobForm values={values} onSaved={onSaved} />}
          </SavedValues>
        </>
      );
    case "factualAnswers":
      return (
        <>
          <p>
            Answer for one country. Skip if you’re unsure. Forms that need those answers will wait
            for you.
          </p>
          <SavedValues path="/settings/answers" schema={AnswersBody}>
            {({ answers }) => (
              <AnswersForm
                main={MAIN_QUESTIONS}
                other={[]}
                stored={answers}
                onboarding
                onSaved={onSaved}
              />
            )}
          </SavedValues>
        </>
      );
  }
}

type Props = {
  facts: SetupView;
  mode: { label: string; detail: string };
  manual: boolean;
  returning: boolean;
  later: boolean;
  questions: boolean;
  match: { href: string; label: string } | null;
  children: ReactNode;
};

export function ActivitySetup({
  facts,
  mode,
  manual,
  returning,
  later,
  questions,
  match,
  children,
}: Props) {
  const router = useRouter();
  const [step, setStep] = useState<GuideStep | null>(() =>
    firstStep(facts, manual, returning, later),
  );
  const [visited, setVisited] = useState<ProfileStep[]>([]);
  const [storySaved, setStorySaved] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  const missing = missingSteps(facts);
  const firstMissing = missing[0];
  useEffect(() => {
    if (step !== previous.current) title.current?.focus();
    previous.current = step;
  }, [step]);

  function close() {
    // Only a display preference. The next visit derives every step from saved answers.
    // biome-ignore lint/suspicious/noDocumentCookie: Fixed display flag, also works over local HTTP.
    document.cookie = `${SETUP_LATER}=1; Path=/; SameSite=Lax; Max-Age=2592000`;
    setStep(null);
    setVisited([]);
    if (manual) router.replace("/", { scroll: false });
  }
  function advance(current: ProfileStep) {
    // A delayed save may complete after the user chose another step or closed setup.
    if (previous.current !== current) return;
    const seen = [...visited, current];
    setVisited(seen);
    setStep(nextStep(facts, seen));
  }

  if (!step)
    return (
      <>
        {children}
        {(firstMissing || questions) && (
          <section className={styles.resume} aria-label="Your next steps">
            {questions && (
              <Link href={COMMON_QUESTIONS}>
                <NotebookPen size={18} aria-hidden="true" />
                Questions in common <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
            {firstMissing && (
              <Link href="/?setup=1">
                Resume setup <span>{names[firstMissing]}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
          </section>
        )}
      </>
    );

  const summary = step === "summary";
  const done = missing.length === 0;
  return (
    <section className={styles.guide} aria-labelledby="setup-title" id="profile-setup">
      <div className={styles.rail}>
        <div className={styles.intro}>
          <p className="up-next-eyebrow">Profile setup</p>
          <button type="button" className={styles.close} onClick={close}>
            {done ? "Close" : "Finish later"}
          </button>
        </div>
        <ol className={styles.steps}>
          {[...PROFILE_STEPS, "story" as const].map((key, i) => {
            const saved = key === "story" ? storySaved : facts[key];
            return (
              <li key={key}>
                <button
                  type="button"
                  className={styles.step}
                  data-saved={saved}
                  aria-current={step === key ? "step" : undefined}
                  onClick={() => setStep(key)}
                >
                  <span className={styles.dot} aria-hidden="true">
                    {saved ? <Check size={16} /> : i + 1}
                  </span>
                  <span className={styles.stepName}>
                    {names[key]}
                    {key === "story" && " (optional)"}
                  </span>
                  <span className={styles.shortName} aria-hidden="true">
                    {shortNames[key]}
                  </span>
                  {saved && <span className="visually-hidden">Saved</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <p className={styles.mode}>
          <ShieldCheck size={17} aria-hidden="true" />
          <span>
            <strong>{mode.label}</strong>
            {mode.detail}
          </span>
        </p>
      </div>
      <div className={styles.content}>
        <h2 id="setup-title" ref={title} tabIndex={-1}>
          {summary
            ? done
              ? "Your profile basics are ready"
              : "Pick up where you left off"
            : headings[step]}
        </h2>
        {summary ? (
          <>
            <p>
              {done
                ? "Northstar can reuse your saved details. Some employers may still need an answer from you."
                : "Only details you saved can be used. Jobs that need missing information may still wait."}
            </p>
            <div className={styles.actions}>
              {firstMissing ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setVisited([]);
                    setStep(firstMissing);
                  }}
                >
                  Continue with {names[firstMissing]}
                </button>
              ) : questions ? (
                <Link className="primary" href={COMMON_QUESTIONS}>
                  Questions in common
                </Link>
              ) : match ? (
                <Link className="primary" href={match.href}>
                  View {match.label}
                </Link>
              ) : (
                <Link className="primary" href="/jobs">
                  See jobs
                </Link>
              )}
              <Link href="/settings/profile">My profile</Link>
              {!storySaved && (
                <button type="button" onClick={() => setStep("story")}>
                  Add a story
                </button>
              )}
            </div>
          </>
        ) : step === "story" ? (
          <>
            <p>Optional. Pick one example and add a few words about your part.</p>
            <StoryHelper
              onDone={() => {
                setStorySaved(true);
                setStep((active) => (active === "story" ? "summary" : active));
              }}
            />
            <button type="button" onClick={() => setStep("summary")}>
              Skip story
            </button>
          </>
        ) : (
          <>
            <ProfileForm key={step} step={step} facts={facts} onSaved={() => advance(step)} />
            <div className={styles.actions}>
              <button type="button" onClick={() => advance(step)}>
                {facts[step] ? "Continue" : step === "resume" ? "Start manually" : "Skip for now"}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              {step === "resume" && !facts.resume && !facts.preferences && (
                <button type="button" onClick={() => setStep("preferences")}>
                  Choose jobs first
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
