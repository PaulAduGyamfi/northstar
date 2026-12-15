"use client";
import {
  Activity,
  BriefcaseBusiness,
  CircleCheck,
  Files,
  Inbox,
  type LucideIcon,
  User,
} from "lucide-react";
import Link from "next/link";
import { AlertDot, useNavAlerts } from "./nav-alerts";
import type { DotStatus } from "./system";

type NavItem = { label: string; href: string; sections: string[]; icon: LucideIcon };
export const TABS: readonly NavItem[] = [
  { label: "Activity", href: "/", sections: ["/", "/career-dna", "/grow"], icon: Activity },
  { label: "Jobs", href: "/jobs", sections: ["/jobs"], icon: BriefcaseBusiness },
  { label: "Applications", href: "/pipeline", sections: ["/pipeline"], icon: Files },
  { label: "Review", href: "/approvals", sections: ["/approvals"], icon: CircleCheck },
  { label: "Inbox", href: "/inbox", sections: ["/inbox", "/interviews"], icon: Inbox },
];
const account = { label: "Account", href: "/settings", sections: ["/settings"] };
const status = { label: "Status", href: "/health", sections: ["/health"] };
export const TOOLS = [account, status];

export function sectionOf(path: string) {
  return (
    [...TABS, ...TOOLS].find((item) =>
      item.sections.some((section) => path === section || path.startsWith(`${section}/`)),
    ) ?? null
  );
}

const STATUS = {
  healthy: "All working",
  degraded: "Needs a look",
  down: "Service down",
  unavailable: "Can't check",
  paused: "Sending paused",
  scanning: "Scanning",
};

export function ReviewCount({ count }: { count: number | null }) {
  if (count === 0) return null;
  return (
    <span className="review-count" data-unknown={count === null}>
      <span aria-hidden="true">{count === null ? "?" : count > 99 ? "99+" : count}</span>
      <span className="visually-hidden">
        {count === null
          ? ", count unavailable"
          : `, ${count} open ${count === 1 ? "task" : "tasks"}`}
      </span>
    </span>
  );
}

export function PillNav({ current, health }: { current: string; health?: DotStatus | null }) {
  const alerts = useNavAlerts(current);
  const active = sectionOf(current);
  const state = alerts.status ?? health ?? "unavailable";
  const description = `Status: ${STATUS[state]}. System details and pause controls`;
  return (
    <>
      <nav className="pill-nav" aria-label="Main">
        {TABS.map(({ icon: Glyph, ...tab }) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.href === active?.href ? "page" : undefined}
          >
            <Glyph className="icon" aria-hidden="true" focusable="false" strokeWidth={1.8} />
            {tab.label}
            {tab.href === "/jobs" && alerts.jobs && <AlertDot label="New matches" />}
            {tab.href === "/approvals" && alerts.review !== undefined && (
              <ReviewCount count={alerts.review} />
            )}
            {tab.href === "/inbox" && alerts.inbox && <AlertDot label="Suggested status changes" />}
          </Link>
        ))}
      </nav>
      <div className="user-tools">
        <Link
          href={status.href}
          aria-current={active === status ? "page" : undefined}
          className="system-link"
          data-status={state}
          aria-label={description}
          title={description}
        >
          <span aria-hidden="true" />
          {STATUS[state]}
        </Link>
        <Link
          href={account.href}
          aria-current={active === account ? "page" : undefined}
          className="account-link"
          aria-label="Account"
          title="Account"
        >
          <span className="avatar avatar-me">
            <User aria-hidden="true" size={21} />
          </span>
          <span className="account-menu-word">Account</span>
        </Link>
      </div>
    </>
  );
}
