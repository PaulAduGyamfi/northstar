import {
  BookOpen,
  ChevronRight,
  ContactRound,
  FileText,
  Gauge,
  ListChecks,
  PenLine,
  Target,
  UserRound,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CANT_READ, jobsSummary, resumeSummary } from "../../../src/account";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { JobPreferencesBody } from "../../../src/job-settings";
import { SESSION_COOKIE } from "../../../src/session";
import { SetupBody } from "../../../src/setup";
import { COMMON_QUESTIONS, missingSteps } from "../../../src/setup-flow";
import { InterviewBody } from "../../../src/stories";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { ListRow, PillLink, RowList, SectionHeader } from "../../../src/ui";
import { VoiceBody } from "../../../src/voice-settings";
import styles from "../profile-settings.module.css";

export const dynamic = "force-dynamic";

// A directory of the original editors. No duplicate profile or personal text in progress labels.
export default async function MyProfile() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [health, setup, jobs, stories, voice] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/settings/jobs", JobPreferencesBody),
    readApi(deps, "/profile/interview", InterviewBody),
    readApi(deps, "/profile/voice", VoiceBody),
  ]);
  if ([health, setup, jobs, stories, voice].some((r) => r.kind === "signed_out"))
    redirect("/sign-in");
  if (health.kind !== "ok")
    return (
      <AppShell current="/settings/profile">
        <h1>My profile</h1>
        <CantReach />
      </AppShell>
    );
  const facts = setup.kind === "ok" ? setup.body : null;
  const missing = facts ? missingSteps(facts) : null;
  const count = stories.kind === "ok" ? stories.body.stories.length : null;
  const prompts = [
    {
      title: "Personal information",
      icon: ContactRound,
      href: "/settings/contact",
      subtitle: !facts
        ? CANT_READ
        : facts.contact
          ? "Contact details saved"
          : "Add your name and contact details",
    },
    {
      title: "Resume and experience",
      icon: FileText,
      href: "/settings/resume",
      subtitle: resumeSummary(facts?.resume ?? null),
    },
    {
      title: "Job preferences",
      icon: Target,
      href: "/settings/jobs",
      subtitle: jobsSummary(jobs.kind === "ok" ? jobs.body : null),
    },
    {
      title: "Application answers",
      icon: ListChecks,
      href: "/settings/answers",
      subtitle: !facts
        ? CANT_READ
        : facts.factualAnswers
          ? "Review saved facts and short answers"
          : "Check your work and visa answers",
    },
    {
      title: "My stories",
      icon: BookOpen,
      href: "/settings/stories",
      subtitle:
        count === null
          ? CANT_READ
          : count === 0
            ? "Add a work example for future drafts"
            : count === 1
              ? "1 saved story"
              : `${count} saved stories`,
    },
    {
      title: "Writing style",
      icon: PenLine,
      href: "/settings/voice",
      subtitle:
        voice.kind !== "ok"
          ? CANT_READ
          : voice.body.newest?.reviewed
            ? "Style saved"
            : voice.body.newest
              ? "Review your style"
              : "Optional · Help drafts sound like you",
    },
    {
      title: "Profile grade",
      icon: Gauge,
      href: "/settings/profile/grade",
      subtitle: "How strong your profiles look, and what to fix",
    },
  ];
  return (
    <AppShell current="/settings/profile" health={dotStatus(health)}>
      <div className={styles.layout}>
        <section className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <UserRound aria-hidden="true" />
            </span>
            <h1>My profile</h1>
          </div>
          <p>
            Keep your details here so you can use them across jobs. You can change them at any time.
          </p>
          <div className="mt-4">
            <PillLink href="/?setup=1#profile-setup">
              {missing?.length ? "Finish setup" : "Review setup"}
            </PillLink>
          </div>
        </section>
        <section aria-labelledby="my-profile-rows">
          <SectionHeader id="my-profile-rows">Details for applications</SectionHeader>
          {[setup, jobs, stories, voice].some((r) => r.kind !== "ok") && (
            <Unreadable what="Some details" />
          )}
          <RowList label="Profile sections">
            {prompts.map(({ title, href, icon: Glyph, subtitle }) => (
              <li key={href}>
                <Link href={href} className="block text-ink no-underline hover:bg-hover">
                  <ListRow
                    lead={
                      <span className="icon-chip">
                        <Glyph size={19} aria-hidden="true" />
                      </span>
                    }
                    title={title}
                    subtitle={subtitle}
                    trailing={<ChevronRight size={18} aria-hidden="true" />}
                  />
                </Link>
              </li>
            ))}
          </RowList>
        </section>
        <div className="card">
          <h2>Questions in common</h2>
          <p>See which jobs need the same answer. Choose what to keep for future forms.</p>
          <Link href={COMMON_QUESTIONS}>Review waiting jobs</Link>
        </div>
      </div>
    </AppShell>
  );
}
