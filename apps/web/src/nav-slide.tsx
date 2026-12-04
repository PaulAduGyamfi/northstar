"use client";

import { useLayoutEffect, useRef } from "react";

// The nav's active pill slides from the tab you were on (NS-340, issue 661). Every page renders its
// own nav, so the last tab's place is kept in this tab's session storage and the new pill starts
// there (`--slide-from`, `--slide-scale`, read by the `tab-slide` animation in globals.css). Without
// script, or with storage blocked, the pill simply sits on its tab. Reduced motion turns the
// animation off in CSS, so nothing here needs to know about it.
const KEY = "northstar.nav-pill";
// Selectors for the active tab and for "More" while the page lives inside it.
const ACTIVE_TAB = ':scope > a[aria-current="page"]';
const ACTIVE_MORE = ':scope > details > summary[data-active="true"]';

export type PillPlace = { left: number; width: number };

// How far, and how much wider or narrower, the pill starts from its last place. Null when there is
// no last place, or it is this one.
export function slideFrom(
  last: PillPlace | null,
  now: PillPlace,
): { from: number; scale: number } | null {
  if (!last || now.width <= 0) return null;
  const from = Math.round(last.left - now.left);
  const scale = Math.round((last.width / now.width) * 1000) / 1000;
  if (from === 0 && scale === 1) return null;
  return { from, scale };
}

function readLast(): PillPlace | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as PillPlace).left === "number" &&
      typeof (parsed as PillPlace).width === "number"
    ) {
      return parsed as PillPlace;
    }
  } catch {
    // Storage blocked or garbled: the pill just doesn't slide.
  }
  return null;
}

export function NavSlide() {
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const nav = marker.current?.parentElement;
    if (!nav) return;
    // The active tab, else "More" while the page lives inside it.
    const active =
      nav.querySelector<HTMLElement>(ACTIVE_TAB) ?? nav.querySelector<HTMLElement>(ACTIVE_MORE);
    if (!active) return;
    const box = active.getBoundingClientRect();
    const navBox = nav.getBoundingClientRect();
    const now = { left: box.left - navBox.left, width: box.width };
    const slide = slideFrom(readLast(), now);
    if (slide && active.tagName === "A") {
      active.style.setProperty("--slide-from", `${slide.from}px`);
      active.style.setProperty("--slide-scale", String(slide.scale));
    }
    nav.setAttribute("data-slide", "");
    try {
      sessionStorage.setItem(KEY, JSON.stringify(now));
    } catch {
      // Nothing to remember it in: the next page's pill won't slide.
    }
  }, []);
  return <span ref={marker} hidden />;
}
