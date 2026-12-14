"use client";

import { MotionConfig } from "motion/react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { useThemeChoice } from "./theme-toggle";

// Honours the user's reduced-motion setting across every spring transition in the app (UX-015),
// restores saved Light / Dark mode, and opens the macOS sidebar's secondary group on desktop.
export function MotionProvider({ children }: { children: ReactNode }) {
  useThemeChoice();
  const pathname = usePathname();

  useEffect(() => {
    void pathname;
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 960px)");
    function syncSidebar() {
      const menu = document.querySelector<HTMLDetailsElement>(".top-bar .more-menu");
      if (!menu) return;
      menu.open = mq.matches;
    }
    syncSidebar();
    mq.addEventListener("change", syncSidebar);
    return () => mq.removeEventListener("change", syncSidebar);
  }, [pathname]);

  return (
    <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 420, damping: 34 }}>
      {children}
    </MotionConfig>
  );
}
