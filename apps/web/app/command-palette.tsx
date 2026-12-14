"use client";

import { Command } from "cmdk";
import {
  Activity,
  Briefcase,
  Calendar,
  CheckCircle2,
  Compass,
  FileText,
  HeartPulse,
  Inbox,
  KeyRound,
  Link2,
  Mail,
  Monitor,
  Moon,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  User,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { applyTheme, type ThemeChoice } from "./theme-toggle";

type PaletteItem = {
  label: string;
  hint?: string;
  href: string;
  icon: typeof Activity;
  keywords?: string;
};

const NAV_ITEMS: readonly PaletteItem[] = [
  { label: "Activity", hint: "Home", href: "/", icon: Activity, keywords: "home today overview" },
  {
    label: "Applications",
    hint: "List and live view",
    href: "/pipeline",
    icon: Inbox,
    keywords: "sent queue status",
  },
  {
    label: "See live progress",
    hint: "Moving right now",
    href: "/pipeline?view=live",
    icon: Compass,
    keywords: "working now live radar",
  },
  {
    label: "To approve",
    hint: "Review items",
    href: "/approvals",
    icon: CheckCircle2,
    keywords: "ok review decide",
  },
  {
    label: "Jobs",
    hint: "Strong matches",
    href: "/jobs",
    icon: Briefcase,
    keywords: "roles matches search",
  },
  { label: "Inbox", hint: "Replies from companies", href: "/inbox", icon: Mail, keywords: "email" },
  {
    label: "Interviews",
    hint: "Prep and times",
    href: "/interviews",
    icon: Calendar,
    keywords: "schedule calls",
  },
  {
    label: "Grow",
    hint: "Skills and courses",
    href: "/grow",
    icon: Sparkles,
    keywords: "learning tracks udemy projects",
  },
  {
    label: "Career DNA",
    hint: "Strengths and fit",
    href: "/career-dna",
    icon: Compass,
    keywords: "profile chart",
  },
  {
    label: "Status",
    hint: "Health and pause switches",
    href: "/health",
    icon: HeartPulse,
    keywords: "pause resume running",
  },
  {
    label: "Account",
    hint: "Settings and details",
    href: "/settings",
    icon: User,
    keywords: "preferences",
  },
];

const ACTION_ITEMS: readonly PaletteItem[] = [
  {
    label: "Add a job by link",
    hint: "Paste a link",
    href: "/jobs",
    icon: Link2,
    keywords: "paste url new role",
  },
  {
    label: "What Northstar does for you",
    hint: "Turn steps on or off",
    href: "/settings/features",
    icon: SlidersHorizontal,
    keywords: "auto mode",
  },
  {
    label: "Send applications for me",
    hint: "Auto-approve rules",
    href: "/settings/send-for-me",
    icon: Send,
    keywords: "rules auto send",
  },
  {
    label: "What jobs you want",
    hint: "Roles, pay, places",
    href: "/settings/jobs",
    icon: Target,
    keywords: "pay floor remote",
  },
  {
    label: "Your resume",
    hint: "Upload or update",
    href: "/settings/resume",
    icon: FileText,
    keywords: "cv pdf",
  },
  {
    label: "Gmail and Calendar",
    hint: "Connect or check",
    href: "/settings/google",
    icon: Mail,
    keywords: "google mail",
  },
  {
    label: "Job site accounts",
    hint: "Saved sign-ins",
    href: "/settings/accounts",
    icon: KeyRound,
    keywords: "passwords logins",
  },
];

const OPEN_EVENT = "northstar:open-command";

export function openCommandPalette() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_EVENT));
  }
}

export function CommandTrigger() {
  return (
    <button
      type="button"
      className="cmdk-trigger"
      onClick={openCommandPalette}
      aria-label="Open quick jump menu"
    >
      <Search className="size-4" aria-hidden="true" strokeWidth={1.8} />
      <span>Jump to</span>
      <span className="cmdk-kbd" aria-hidden="true">
        ⌘K
      </span>
    </button>
  );
}

// Command palette (UX-012): jump anywhere or start an action in a few keystrokes.
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((was) => !was);
      } else if (event.key === "Escape") {
        setOpen(false);
      }
    }
    function onOpen() {
      setOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  function pickTheme(choice: ThemeChoice) {
    applyTheme(choice);
    setOpen(false);
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="cmdk-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Quick jump"
        >
          <motion.div
            className="cmdk-shell"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ type: "spring", stiffness: 460, damping: 34 }}
            onClick={(event) => event.stopPropagation()}
          >
            <Command label="Quick jump">
              <div className="cmdk-input-wrap">
                <Search className="cmdk-search-icon" aria-hidden="true" strokeWidth={1.8} />
                <Command.Input
                  autoFocus
                  className="cmdk-input"
                  placeholder="Jump to a page or setting"
                />
                <button
                  type="button"
                  className="cmdk-esc"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                >
                  Esc
                </button>
              </div>
              <Command.List className="cmdk-list">
                <Command.Empty className="cmdk-empty">Nothing matches that search.</Command.Empty>
                <Command.Group heading="Pages" className="cmdk-group">
                  {NAV_ITEMS.map((item) => {
                    const Glyph = item.icon;
                    return (
                      <Command.Item
                        key={item.href + item.label}
                        value={`${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`}
                        onSelect={() => go(item.href)}
                        className="cmdk-item"
                      >
                        <Glyph className="cmdk-item-icon" aria-hidden="true" strokeWidth={1.8} />
                        <span className="cmdk-item-label">{item.label}</span>
                        {item.hint ? <span className="cmdk-item-hint">{item.hint}</span> : null}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
                <Command.Group heading="Actions and settings" className="cmdk-group">
                  {ACTION_ITEMS.map((item) => {
                    const Glyph = item.icon;
                    return (
                      <Command.Item
                        key={item.href + item.label}
                        value={`${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`}
                        onSelect={() => go(item.href)}
                        className="cmdk-item"
                      >
                        <Glyph className="cmdk-item-icon" aria-hidden="true" strokeWidth={1.8} />
                        <span className="cmdk-item-label">{item.label}</span>
                        {item.hint ? <span className="cmdk-item-hint">{item.hint}</span> : null}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
                <Command.Group heading="Look" className="cmdk-group">
                  <Command.Item
                    value="Light mode bright day"
                    onSelect={() => pickTheme("light")}
                    className="cmdk-item"
                  >
                    <Sun className="cmdk-item-icon" aria-hidden="true" strokeWidth={1.8} />
                    <span className="cmdk-item-label">Light mode</span>
                    <span className="cmdk-item-hint">Clean daylight</span>
                  </Command.Item>
                  <Command.Item
                    value="Dark mode night black"
                    onSelect={() => pickTheme("dark")}
                    className="cmdk-item"
                  >
                    <Moon className="cmdk-item-icon" aria-hidden="true" strokeWidth={1.8} />
                    <span className="cmdk-item-label">Dark mode</span>
                    <span className="cmdk-item-hint">True dark</span>
                  </Command.Item>
                  <Command.Item
                    value="Match device auto system"
                    onSelect={() => pickTheme("auto")}
                    className="cmdk-item"
                  >
                    <Monitor className="cmdk-item-icon" aria-hidden="true" strokeWidth={1.8} />
                    <span className="cmdk-item-label">Match device</span>
                    <span className="cmdk-item-hint">Follow your setting</span>
                  </Command.Item>
                </Command.Group>
              </Command.List>
            </Command>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
