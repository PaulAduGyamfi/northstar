"use client";

import type { HTMLAttributes } from "react";
import { watchMotion } from "./motion-visibility";

// Attach the observer to the existing wrapper. The artwork stays server-renderable.
export function MotionSurface({
  as: Tag = "span",
  active = true,
  ...props
}: HTMLAttributes<HTMLElement> & { as?: "span" | "div" | "header"; active?: boolean }) {
  return <Tag ref={active ? watchMotion : undefined} {...props} />;
}
