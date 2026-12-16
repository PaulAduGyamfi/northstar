"use client";
import { useState } from "react";
import { ResumeChoices } from "../../approvals/resume-choices";
import { ResumePreview } from "../../approvals/resume-preview";

// The job page's resume (NS-413): the preview, and Paul's choices for it (slice 2). A save makes
// the preview start over, so "Open the resume" reads the new one.
export function JobResume({ jobId, jobTitle }: { jobId: string; jobTitle: string }) {
  const [version, setVersion] = useState(0);
  return (
    <>
      <ResumePreview
        key={version}
        jobId={jobId}
        missing="Northstar hasn't made a resume for this job yet."
        jobTitle={jobTitle}
      />
      <ResumeChoices jobId={jobId} onSaved={() => setVersion((v) => v + 1)} />
    </>
  );
}
