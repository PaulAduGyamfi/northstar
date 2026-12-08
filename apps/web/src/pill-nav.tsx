import Link from "next/link";
import { Icon, type IconName } from "./icons";
import type { DotStatus } from "./system";

// The PillNav (tokens.md, UX-013): four primary tabs, then "More" for every other page, so each
// page can be reached from the nav and the place it lives is marked (NS-292 slice 2).
type NavItem = { label: string; href: string; section: string; icon?: IconName };

export const TABS: readonly NavItem[] = [
  { label: "Activity", href: "/", section: "/", icon: "activity" },
  { label: "Applications", href: "/pipeline", section: "/pipeline", icon: "briefcase" },
  { label: "Jobs", href: "/jobs", section: "/jobs", icon: "inbox" },
  { label: "Settings", href: "/settings", section: "/settings", icon: "gear" },
];

export const MORE: readonly NavItem[] = [
  { label: "To approve", href: "/approvals", section: "/approvals" },
  { label: "Inbox", href: "/inbox", section: "/inbox" },
  { label: "Grow", href: "/grow", section: "/grow" },
  { label: "Interviews", href: "/interviews", section: "/interviews" },
  { label: "Career DNA", href: "/career-dna", section: "/career-dna" },
  { label: "Status", href: "/health", section: "/health" },
];

// The nav item a page lives under: Today only for "/" itself, any other section for its path and
// the paths under it (/pipeline/metrics is My applications). Null when no item owns the path.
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

export function PillNav({ current, health }: { current: string; health?: DotStatus | null }) {
  const active = sectionOf(current);
  const inMore = active !== null && MORE.includes(active);
  return (
    <nav className="pill-nav" aria-label="Main">
      {TABS.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={tab === active ? "page" : undefined}>
          {tab.icon ? <Icon name={tab.icon} /> : null}
          {tab.label}
        </Link>
      ))}
      {/* A disclosure, not a script-driven menu: it works without JavaScript and with the
          keyboard (Enter or Space on "More"). Its summary is lit when the page lives inside. */}
      <details className="more-menu">
        <summary data-active={inMore ? "true" : undefined}>
          <Icon name="grid" />
          More
          {/* The current item sits inside a closed disclosure, out of a screen reader's reach,
              so the summary says where the page is too. */}
          {inMore ? <span className="visually-hidden">, you are on {active?.label}</span> : null}
        </summary>
        <ul>
          {MORE.map((item) => (
            <li key={item.href}>
              <Link href={item.href} aria-current={item === active ? "page" : undefined}>
                {item.label}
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
            System status
          </span>
        </Link>
      ) : null}
    </nav>
  );
}
