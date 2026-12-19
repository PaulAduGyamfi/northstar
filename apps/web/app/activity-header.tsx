"use client";

import { ArrowUpRight, Pause, Play, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MotionSurface } from "../src/motion-surface";

export function ActivityHeader({ mode, working }: { mode: string; working: boolean }) {
  const [paused, setPaused] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const Playback = paused ? Play : Pause;

  return (
    <MotionSurface as="header" className="activity-command" data-paused={paused}>
      <div className="activity-command-title">
        <h1>Your activity</h1>
        <Link href="/health#pause-or-resume" className="activity-command-sub">
          {mode}
          <SlidersHorizontal size={15} aria-hidden="true" />
          <span className="visually-hidden">Pause or resume sending</span>
        </Link>
      </div>
      <Link
        href="/pipeline?view=live"
        className="live-chip inline-flex min-h-(--tap) items-center gap-2 rounded-full px-4 text-sub font-medium no-underline"
        data-working={working}
      >
        <span className="live-chip-dot size-2 rounded-full" aria-hidden="true" />
        See progress <ArrowUpRight size={17} aria-hidden="true" />
      </Link>

      <div className="activity-sky">
        <span className="sky-orbit" aria-hidden="true" />
        <span className="sky-orbit sky-orbit-inner" aria-hidden="true" />
        <span className="sky-star" aria-hidden="true">
          <span
            className="sky-gem"
            data-spinning={spinning}
            onAnimationEnd={() => setSpinning(false)}
          />
        </span>
        {/* The hit target stays still while the star moves. */}
        <button
          type="button"
          className="sky-spin"
          aria-label="Spin Northstar"
          title="Spin Northstar"
          onClick={() => setSpinning(true)}
        />
      </div>
      <button
        type="button"
        className="sky-playback"
        aria-label={paused ? "Resume sky animation" : "Pause sky animation"}
        onClick={() => setPaused(!paused)}
      >
        <Playback size={13} fill="currentColor" aria-hidden="true" />
        <span>
          {paused ? "Resume sky" : "Pause sky"} <span>animation</span>
        </span>
      </button>
    </MotionSurface>
  );
}
