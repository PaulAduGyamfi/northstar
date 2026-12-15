"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import {
  type AiProjectBody,
  addProjectWords,
  claudeProjectFromHash,
  PROJECT_STATUS_WORDS,
  PROVIDER_WORDS,
  projectProgressLine,
  syncProjectWords,
  updatedAgoLine,
} from "../../src/ai-projects";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { safeHref } from "../../src/handoffs";
import { Icon } from "../../src/icons";
import { REACH_FAILED } from "../../src/plain-words";
import styles from "./grow.module.css";

type Props = {
  initial: AiProjectBody[];
  nowIso: string;
};

export function AiProjects({ initial, nowIso }: Props) {
  const router = useRouter();
  const [projects, setProjects] = useState<AiProjectBody[]>(initial);
  const [projectUrl, setProjectUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const now = new Date(nowIso);

  useEffect(() => {
    const project = claudeProjectFromHash(window.location.hash);
    if (!project) return;
    setProjectUrl(project);
    window.history.replaceState(window.history.state, "", "#ai-projects");
    document.getElementById("ai-projects")?.scrollIntoView({ block: "center" });
  }, []);

  // Quietly refresh synced projects when returning to /grow from a Claude artifact tab.
  useEffect(() => {
    const refreshFromServer = () => {
      if (document.visibilityState === "hidden") return;
      void apiFetch("/api/growth/projects", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { projects?: AiProjectBody[] } | null) => {
          if (data?.projects) setProjects(data.projects);
        })
        .catch(() => {});
    };
    window.addEventListener("focus", refreshFromServer);
    document.addEventListener("visibilitychange", refreshFromServer);
    return () => {
      window.removeEventListener("focus", refreshFromServer);
      document.removeEventListener("visibilitychange", refreshFromServer);
    };
  }, []);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    const url = projectUrl.trim();
    if (!url) {
      setNotice("Paste a full https link first.");
      return;
    }
    setAdding(true);
    setNotice(null);
    try {
      const res = await apiFetch("/api/growth/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectUrl: url }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        project?: AiProjectBody;
        syncedFromLink?: boolean;
      };
      setNotice(addProjectWords(res.status, body.syncedFromLink));
      if (res.ok && body.project) {
        const saved = body.project;
        setProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
        setProjectUrl("");
        router.refresh();
      }
    } catch (caught) {
      setNotice(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setAdding(false);
    }
  }

  async function syncProject(projectId: string) {
    setBusyId(projectId);
    setNotice(null);
    try {
      const res = await apiFetch("/api/growth/projects/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        project?: AiProjectBody;
        syncedFromLink?: boolean;
      };
      setNotice(syncProjectWords(res.status, body.syncedFromLink));
      if (res.ok && body.project) {
        const updated = body.project;
        setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
        router.refresh();
      }
    } catch (caught) {
      setNotice(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusyId(null);
    }
  }

  async function removeProject(projectId: string) {
    setBusyId(projectId);
    setNotice(null);
    try {
      const res = await apiFetch("/api/growth/projects/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== projectId));
        setNotice("Project removed.");
        router.refresh();
      } else {
        setNotice("Couldn't save that right now. Try again.");
      }
    } catch (caught) {
      setNotice(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className={`card ${styles.courseSection}`} aria-labelledby="ai-projects">
      <div className={styles.heading}>
        <span className="icon-chip">
          <Icon name="sparkle" />
        </span>
        <h2 id="ai-projects">AI projects</h2>
      </div>
      <p className={`muted ${styles.courseNote}`}>
        Paste any Claude artifact or AI project link. Name and progress sync on their own.
      </p>

      <form className={styles.projectForm} onSubmit={(e) => void handleAdd(e)}>
        <div className={styles.projectLinkRow}>
          <label className={styles.projectLinkField}>
            Project link
            <input
              className="field"
              type="url"
              required
              placeholder="https://claude.ai/artifact/..."
              value={projectUrl}
              onChange={(e) => setProjectUrl(e.target.value)}
            />
          </label>
          <button type="submit" className="secondary" disabled={adding}>
            {adding ? "Syncing…" : "Track project"}
          </button>
        </div>
        {notice ? (
          <p className={`muted ${styles.projectNotice}`} role="status" aria-live="polite">
            {notice}
          </p>
        ) : null}
      </form>

      {projects.length > 0 ? (
        <div className={styles.courseGrid}>
          {projects.map((project) => {
            const href = safeHref(project.projectUrl);
            const tone =
              project.status === "done" ? "good" : project.status === "paused" ? "quiet" : "info";
            return (
              <article key={project.id} className={styles.courseCard}>
                <div className={styles.courseHeader}>
                  <div>
                    <h3>{project.title}</h3>
                    <p className={styles.trackMeta}>
                      <span className="badge" data-tone="info">
                        {PROVIDER_WORDS[project.provider]}
                      </span>
                      <span className="badge" data-tone={tone}>
                        {PROJECT_STATUS_WORDS[project.status]}
                      </span>
                      <span className="muted">{updatedAgoLine(project.updatedAt, now)}</span>
                    </p>
                  </div>
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`link-arrow ${styles.link}`}
                    >
                      Open link
                    </a>
                  ) : null}
                </div>

                <div className={styles.progress}>
                  <span>{projectProgressLine(project)}</span>
                  <progress
                    value={project.percent}
                    max={100}
                    aria-label={`${project.title} done`}
                  />
                </div>

                <div className={styles.projectControls}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId === project.id}
                    onClick={() => void syncProject(project.id)}
                  >
                    Sync now
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId === project.id}
                    onClick={() => void removeProject(project.id)}
                  >
                    Remove
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
