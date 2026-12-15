import {
  ChevronRight,
  FileText,
  ListChecks,
  type LucideIcon,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ACCOUNT_SHORTCUTS,
  answersSummary,
  jobsSummary,
  presetSummary,
  resumeSummary,
  type ShortcutKey,
  sendSummary,
} from "../../src/account";
import { AppShell } from "../../src/app-shell";
import { CantReach, Unreadable } from "../../src/cant-reach";
import { CareerMark } from "../../src/career-mark";
import { webConfig } from "../../src/config";
import { FeaturesBody } from "../../src/feature-settings";
import { JobPreferencesBody } from "../../src/job-settings";
import { SendForMeBody } from "../../src/send-for-me";
import { SESSION_COOKIE } from "../../src/session";
import { SETTINGS_GROUPS } from "../../src/settings-index";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { ThemeSwitch } from "../../src/theme-switch";
import { ListRow, SectionHeader } from "../../src/ui";
import { AddPasskey } from "../add-passkey";
import { Notifications } from "../notifications";
import { SignOutButton } from "../sign-out-button";
import styles from "./career-links.module.css";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Each summary can fail independently. No settings are shown without a session.
export default async function AccountPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [health, features, sending, jobs, setup] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/settings/features", FeaturesBody),
    readApi(deps, "/settings/send-for-me", SendForMeBody),
    readApi(deps, "/settings/jobs", JobPreferencesBody),
    readApi(deps, "/setup", SetupBody),
  ]);
  if ([health, features, sending, jobs, setup].some((read) => read.kind === "signed_out"))
    redirect("/sign-in");
  if (health.kind !== "ok") {
    return (
      <AppShell current="/settings">
        <h1>Account</h1>
        <CantReach />
        <SignOutButton />
      </AppShell>
    );
  }
  const feats = features.kind === "ok" ? features.body : null;
  const icons: Record<ShortcutKey, LucideIcon> = {
    preset: SlidersHorizontal,
    answers: ListChecks,
    jobs: Target,
    resume: FileText,
  };
  const now: Record<ShortcutKey, string> = {
    preset: presetSummary(feats),
    answers: answersSummary(setup.kind === "ok" ? setup.body.factualAnswers : null),
    jobs: jobsSummary(jobs.kind === "ok" ? jobs.body : null),
    resume: resumeSummary(setup.kind === "ok" ? setup.body.resume : null),
  };
  const rule = sendSummary(sending.kind === "ok" ? sending.body : null, feats);
  // A read that failed: say so once, with Try again, never a dead end (NS-328 slice 4c).
  const someUnread = [features, sending, jobs, setup].some((read) => read.kind !== "ok");

  return (
    <AppShell current="/settings" health={dotStatus(health)}>
      <h1>Account</h1>
      <nav aria-label="Career tools" className={styles.career}>
        <Link href="/career-dna">
          <CareerMark kind="dna" />
          <span>
            <strong>Career DNA</strong>
            <small>Strengths and career paths</small>
          </span>
          <ChevronRight aria-hidden="true" size={28} />
        </Link>
        <Link href="/grow">
          <CareerMark kind="growth" />
          <span>
            <strong>Grow</strong>
            <small>Skills and weekly goals</small>
          </span>
          <ChevronRight aria-hidden="true" size={28} />
        </Link>
      </nav>
      <section className="mt-6 flex flex-col gap-2" aria-labelledby="your-agent">
        <SectionHeader id="your-agent">Shortcuts</SectionHeader>
        {someUnread ? <Unreadable what="Some of these settings" /> : null}
        <ul className="row-list m-0 grid list-none grid-cols-1 p-0 sm:grid-cols-2 sm:[&>li:nth-last-child(2)_.list-row-body]:border-b-0">
          {ACCOUNT_SHORTCUTS.map((row) => (
            <li key={row.key}>
              <SettingRow
                href={row.href}
                icon={icons[row.key]}
                title={row.title}
                subtitle={now[row.key]}
              />
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-6" aria-labelledby="all-settings">
        <SectionHeader id="all-settings">All settings</SectionHeader>
        {SETTINGS_GROUPS.map((group) => {
          if (group.key === "security") {
            return (
              <section className="home-group pb-4" key={group.key}>
                <h3 className="my-3 text-row">{group.heading}</h3>
                <div className="account-actions">
                  <AddPasskey />
                  <SignOutButton />
                </div>
              </section>
            );
          }
          const rows = (
            <ul className="row-list m-0 list-none p-0">
              {group.pages.map((page) => (
                <li key={page.href}>
                  <SettingRow
                    href={page.href}
                    title={page.title}
                    subtitle={page.href === "/settings/send-for-me" ? rule : page.line}
                  />
                </li>
              ))}
            </ul>
          );
          if (group.key === "notifications") {
            return (
              <section className="home-group pb-4" id="notifications" key={group.key}>
                <h3 className="my-3 text-row">{group.heading}</h3>
                {rows}
                <Notifications />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-row font-semibold">Light or dark mode</span>
                  <ThemeSwitch />
                </div>
              </section>
            );
          }
          // Avoid a two-click path to a group containing just one form.
          const single = group.pages.length === 1 ? group.pages[0] : null;
          if (single)
            return (
              <Link
                key={group.key}
                className="home-group flex min-h-11 items-center justify-between gap-3 text-row font-semibold text-ink no-underline hover:bg-hover"
                href={single.href}
              >
                {group.heading}
                <ChevronRight aria-hidden="true" size={17} className="text-muted" />
              </Link>
            );
          return (
            <details key={group.key} name="account-pages" className="home-group">
              <summary>
                {group.heading}
                <ChevronRight aria-hidden="true" size={17} />
              </summary>
              {rows}
            </details>
          );
        })}
      </section>
    </AppShell>
  );
}

// One settings row: an icon (decoration), the setting over where it stands, and a chevron.
function SettingRow({
  href,
  icon: Glyph,
  title,
  subtitle,
}: {
  href: string;
  icon?: LucideIcon;
  title: string;
  subtitle: string;
}) {
  return (
    <Link href={href} className="row-link block text-ink no-underline hover:bg-hover">
      <ListRow
        lead={
          Glyph ? (
            <span
              className="inline-grid size-10 shrink-0 place-items-center rounded-full bg-raised text-ink"
              aria-hidden="true"
            >
              <Glyph className="size-5" strokeWidth={1.8} />
            </span>
          ) : undefined
        }
        title={title}
        subtitle={subtitle}
        trailing={<ChevronRight className="size-4" aria-hidden="true" />}
      />
    </Link>
  );
}
