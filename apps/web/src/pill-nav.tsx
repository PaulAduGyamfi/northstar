"use client";
import {
  Activity,
  BriefcaseBusiness,
  Inbox,
  LayoutGrid,
  type LucideIcon,
  User,
} from "lucide-react";
import Link from "next/link";
import { AlertDot, useNavAlerts } from "./nav-alerts";
import type { DotStatus } from "./system";

// The dock (NS-366, issue 746; it keeps the PillNav's name and class, UX-013): a floating glass
// pill at the bottom of every page with Paul's four tabs, Activity, Jobs, Applications and Account,
// then "More" for every other page, so each page can be reached and the place it lives is marked.
type NavItem = { label: string; href: string; section: string; icon?: LucideIcon };

export const TABS: readonly NavItem[] = [
  { label: "Activity", href: "/", section: "/", icon: Activity },
  { label: "Jobs", href: "/jobs", section: "/jobs", icon: BriefcaseBusiness },
  { label: "Applications", href: "/pipeline", section: "/pipeline", icon: Inbox },
  { label: "Account", href: "/settings", section: "/settings", icon: User },
];

export const MORE: readonly NavItem[] = [
  { label: "To approve", href: "/approvals", section: "/approvals" },
  { label: "Inbox", href: "/inbox", section: "/inbox" },
  { label: "Interviews", href: "/interviews", section: "/interviews" },
  { label: "Grow", href: "/grow", section: "/grow" },
  { label: "Career DNA", href: "/career-dna", section: "/career-dna" },
  { label: "Status", href: "/health", section: "/health" },
];

// The nav item a page lives under: Activity only for "/" itself, any other section for its path
// and the paths under it (/pipeline/metrics is Applications). Null when no item owns the path.
export function sectionOf(path: string): NavItem | null {
  for (const item of [...TABS, ...MORE]) {
    if (item.section === "/") {
      if (path === "/") return item;
    } else if (path === item.section || path.startsWith(`${item.section}/`)) {
      return item;
    }
  }
  return null;
}

// The HealthDot (tokens.md, RES-013): the overall status as a dot, with words for screen readers.
const DOT_LABEL: Record<DotStatus, string> = {
  healthy: "Status: everything is working",
  degraded: "Status: something needs a look",
  down: "Status: can't be read",
};

// The dot's words beside it on a wide screen (#574 item 17: a dot alone said nothing, and a
// status is never shown by color alone). A phone has Status under More instead.
export const DOT_WORD: Record<DotStatus, string> = {
  healthy: "All working",
  degraded: "Needs a look",
  down: "Can't check",
};

// An icon beside a tab's word. Decoration only: the word says the same, so screen readers skip it.
function TabIcon({ icon: Glyph }: { icon: LucideIcon }) {
  return <Glyph className="icon" aria-hidden="true" focusable="false" strokeWidth={1.8} />;
}

export function PillNav({ current, health }: { current: string; health?: DotStatus | null }) {
  const alerts: Record<string, boolean | null> = {
    ...useNavAlerts(current),
    "/health": health === "degraded" || health === "down",
  };
  const active = sectionOf(current);
  const inMore = active !== null && MORE.includes(active);
  return (
    <nav className="pill-nav" aria-label="Main">
      {TABS.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={tab === active ? "page" : undefined}>
          {tab.icon ? <TabIcon icon={tab.icon} /> : null}
          {tab.label}
          {alerts[tab.href] && (
            <AlertDot label={tab.href === "/jobs" ? "New matches" : "Needs attention"} />
          )}
        </Link>
      ))}
      {/* A disclosure, not a script-driven menu: it works without JavaScript and with the
          keyboard (Enter or Space on "More"). Its summary is lit when the page lives inside. */}
      <details className="more-menu">
        <summary data-active={inMore ? "true" : undefined}>
          <TabIcon icon={LayoutGrid} />
          More
          {MORE.some((item) => alerts[item.href]) && <AlertDot />}
          {/* The current item sits inside a closed disclosure, out of a screen reader's reach,
              so the summary says where the page is too. */}
          {inMore ? <span className="visually-hidden">, you are on {active?.label}</span> : null}
        </summary>
        <ul>
          {MORE.map((item) => (
            <li key={item.href}>
              <Link href={item.href} aria-current={item === active ? "page" : undefined}>
                {item.label}
                {alerts[item.href] && <AlertDot />}
              </Link>
            </li>
          ))}
        </ul>
      </details>
      {health ? (
        <Link
          href="/health"
          className="health-dot"
          data-status={health}
          aria-label={DOT_LABEL[health]}
          title={DOT_LABEL[health]}
        >
          <span className="health-indicator" aria-hidden="true" />
          <span className="health-name" aria-hidden="true">
            {DOT_WORD[health]}
          </span>
        </Link>
      ) : null}
    </nav>
  );
}
