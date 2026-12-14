"use client";

import { Moon, Sun } from "lucide-react";

export function ThemeSwitch() {
  function toggle() {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    document.cookie = `ns_theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", next);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
  }
  return (
    <button type="button" className="theme-switch" onClick={toggle}>
      <span className="to-dark">
        <Moon size={19} aria-hidden="true" />
        <span className="visually-hidden">Use dark mode</span>
      </span>
      <span className="to-light">
        <Sun size={19} aria-hidden="true" />
        <span className="visually-hidden">Use light mode</span>
      </span>
    </button>
  );
}
