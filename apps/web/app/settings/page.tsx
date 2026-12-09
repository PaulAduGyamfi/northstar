import {
  ChevronRight,
  FileText,
  Gauge,
  type LucideIcon,
  Send,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AGENT_ROWS,
  type AgentRowKey,
  jobsSummary,
  limitSummary,
  otherSettings,
  presetSummary,
  resumeSummary,
  sendSummary,
} from "../../src/account";
import { AppShell } from "../../src/app-shell";
import { CantReach, Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { FeaturesBody } from "../../src/feature-settings";
import { JobPreferencesBody } from "../../src/job-settings";
import { SendForMeBody } from "../../src/send-for-me";
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { ListRow, SectionHeader } from "../../src/ui";

// Asked for on every request: it needs Paul's session.
export const dynamic = "force-dynamic";

// Account (NS-366, issue 746; Settings since NS-292): Paul's agent settings in one place, each row
// saying where it stands now and opening the page that changes it, then every other Settings page
// in its group (`SETTINGS_GROUPS`, NS-303). Nothing is changed on this page. Signed out redirects
// to sign-in; an unreachable API shows nothing else (web.md). Each read fails alone.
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
  if (health.kind === "signed_out") redirect("/sign-in");
  if (health.kind === "unreachable") {
    return (
      <AppShell current="/settings">
        <h1>Account</h1>
        <CantReach />
      </AppShell>
    );
  }
  const feats = features.kind === "ok" ? features.body : null;
  // Each row's icon (decoration) and where it stands now, by its key in AGENT_ROWS.
  const icons: Record<AgentRowKey, LucideIcon> = {
    preset: SlidersHorizontal,
    send: Send,
    jobs: Target,
    resume: FileText,
    limit: Gauge,
  };
  const now: Record<AgentRowKey, string> = {
    preset: presetSummary(feats),
    send: sendSummary(sending.kind === "ok" ? sending.body : null),
    jobs: jobsSummary(jobs.kind === "ok" ? jobs.body : null),
    resume: resumeSummary(setup.kind === "ok" ? setup.body.resume : null),
    limit: limitSummary(feats),
  };
  // A read that failed: say so once, with Try again, never a dead end (NS-328 slice 4c).
  const someUnread = [features, sending, jobs, setup].some((read) => read.kind !== "ok");

  return (
    <AppShell current="/settings" health={dotStatus(health)}>
      <h1>Account</h1>
      <section className="mt-6 flex flex-col gap-2" aria-labelledby="your-agent">
        <SectionHeader id="your-agent">What Northstar does for you</SectionHeader>
        {someUnread ? <Unreadable what="Some of these settings" /> : null}
        <ul className="row-list m-0 list-none p-0">
          {AGENT_ROWS.map((row) => (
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
      {otherSettings().map((group) => (
        <section
          key={group.heading}
          className="mt-8 flex flex-col gap-2"
          aria-labelledby={`group-${group.heading}`}
        >
          <SectionHeader id={`group-${group.heading}`}>{group.heading}</SectionHeader>
          <ul className="row-list m-0 list-none p-0">
            {group.pages.map((page) => (
              <li key={page.href}>
                <SettingRow href={page.href} title={page.title} subtitle={page.line} />
              </li>
            ))}
          </ul>
        </section>
      ))}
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
