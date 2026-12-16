"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "../../../src/client-fetch";
import type { InterviewView, Post } from "../../../src/stories";
import { StoryHelper } from "./story-helper";
import { StoryInterview } from "./story-interview";

// The story interview's area (NS-324 slice 4b). It stays mounted when the page reloads its data,
// so what happened to the last line (kept, skipped) stays on screen while the next line shows.
// The interview inside is keyed on the resume line only: a new interview id for the same line never
// throws away what Paul typed.
export function StoryArea({ view }: { view: InterviewView }) {
  const router = useRouter();
  const [notice, setNotice] = useState<string[]>([]);
  const post: Post = async (path, body, timeoutMs) => {
    const res = await apiFetch(
      `/api/profile/interview/${path}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      fetch,
      timeoutMs,
    );
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  return (
    <>
      <StoryHelper onDone={() => router.refresh()} />
      <details open={view.interviewId !== null}>
        <summary>Take the full story interview</summary>
        <div role="status" aria-live="polite">
          {notice.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        {view.atom === null ? (
          <p>
            No line of your resume is waiting for a story. Each one has a story or was skipped, or
            no resume is added yet. <Link href="/settings/resume">Add your resume</Link>
          </p>
        ) : (
          <StoryInterview
            key={view.atom.id}
            view={view}
            post={post}
            onDone={(lines) => {
              setNotice(lines);
              // The next line, and the updated list of stories.
              router.refresh();
            }}
          />
        )}
      </details>
    </>
  );
}
