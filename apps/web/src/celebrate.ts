"use client";

import confetti from "canvas-confetti";

// Earned celebration burst (UX-031, UX-044): brief, warm Polaris brass and sage burst for real
// milestones such as clearing the approval queue. Never fires under prefers-reduced-motion, and
// reads every color from the document's CSS tokens so no hex literal lives outside globals.css.
export function celebrateClear() {
  if (typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const styles = getComputedStyle(document.documentElement);
  const colors = [
    styles.getPropertyValue("--accent-gold").trim(),
    styles.getPropertyValue("--success").trim(),
    styles.getPropertyValue("--action").trim(),
    styles.getPropertyValue("--sky").trim(),
  ].filter(Boolean);
  void confetti({
    particleCount: 48,
    spread: 62,
    startVelocity: 28,
    decay: 0.92,
    scalar: 0.85,
    origin: { y: 0.62 },
    colors: colors.length > 0 ? colors : undefined,
    disableForReducedMotion: true,
  });
}
