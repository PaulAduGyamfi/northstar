"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export type ThemeChoice = "auto" | "light" | "dark";

const STORAGE_KEY = "northstar:theme";
const THEME_EVENT = "northstar:theme-change";

function readStoredTheme(): ThemeChoice {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "auto") return raw;
  } catch {
    // Storage may be unavailable in private windows; fall back to device setting.
  }
  return "auto";
}

export function applyTheme(choice: ThemeChoice) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (choice === "auto") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", choice);
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Ignore storage quota or privacy errors.
  }
  window.dispatchEvent(new CustomEvent<ThemeChoice>(THEME_EVENT, { detail: choice }));
}

export function useThemeChoice(): [ThemeChoice, (next: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>("auto");

  useEffect(() => {
    const initial = readStoredTheme();
    setChoice(initial);
    const root = document.documentElement;
    if (initial === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", initial);

    function onChange(event: Event) {
      const next = (event as CustomEvent<ThemeChoice>).detail;
      if (next === "auto" || next === "light" || next === "dark") {
        setChoice(next);
      }
    }
    window.addEventListener(THEME_EVENT, onChange);
    return () => window.removeEventListener(THEME_EVENT, onChange);
  }, []);

  return [choice, applyTheme];
}

// Compact one-tap appearance button for toolbar headers: switches between Light and Dark.
export function ThemeQuickButton() {
  const [choice, setChoice] = useThemeChoice();
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const isDark = choice === "dark" || (choice === "auto" && systemDark);
  const next: ThemeChoice = isDark ? "light" : "dark";

  return (
    <button
      type="button"
      className="theme-chip"
      onClick={() => setChoice(next)}
      aria-label={isDark ? "Switch to Light mode" : "Switch to Dark mode"}
      title={isDark ? "Switch to Light mode" : "Switch to Dark mode"}
    >
      {isDark ? (
        <Sun className="size-4" aria-hidden="true" strokeWidth={1.8} />
      ) : (
        <Moon className="size-4" aria-hidden="true" strokeWidth={1.8} />
      )}
      <span>{isDark ? "Light" : "Dark"}</span>
    </button>
  );
}

// Three-way Light / Dark / Auto segmented picker inside the Account menu.
export function ThemeSwitcher() {
  const [choice, setChoice] = useThemeChoice();
  const options: { key: ThemeChoice; label: string; icon: typeof Sun }[] = [
    { key: "light", label: "Light", icon: Sun },
    { key: "dark", label: "Dark", icon: Moon },
    { key: "auto", label: "Auto", icon: Monitor },
  ];

  return (
    <fieldset className="theme-switcher">
      <legend className="visually-hidden">Look</legend>
      {options.map(({ key, label, icon: Glyph }) => (
        <button
          key={key}
          type="button"
          className="theme-option"
          aria-pressed={choice === key}
          onClick={() => setChoice(key)}
        >
          <Glyph className="size-4" aria-hidden="true" strokeWidth={1.8} />
          <span>{label}</span>
        </button>
      ))}
    </fieldset>
  );
}
