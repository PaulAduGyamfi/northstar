export const $ = (sel, root = document) => root.querySelector(sel),
  $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
export const motion = { paused: reducedMotion.matches, time: 1.1 };
const easing = "cubic-bezier(.18,.87,.27,1)";

export function effect(el, frames, duration, delay = 0, curve = easing) {
  if (motion.paused) return;
  return el.animate(frames, { duration, delay, easing: curve, fill: "backwards" });
}
export function reveal(node, delay = 0) {
  effect(
    node,
    [
      { opacity: 0, transform: "translateY(12px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    500,
    delay,
  );
}
