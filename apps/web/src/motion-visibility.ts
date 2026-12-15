// All motion surfaces on the page share one observer and one tab listener.
// Report visibility only. Each caller owns its reduced-motion alternative.
type Listener = (visible: boolean) => void;
type Target = { inView: boolean; listeners: Set<Listener> };
const targets = new Map<Element, Target>();
let observer: IntersectionObserver | undefined;

function tabChanged() {
  for (const { inView, listeners } of targets.values()) {
    if (inView) for (const listener of listeners) listener(!document.hidden);
  }
}

function intersections(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting } of entries) {
    const record = targets.get(target);
    if (!record || record.inView === isIntersecting) continue;
    record.inView = isIntersecting;
    if (!document.hidden) for (const listener of record.listeners) listener(isIntersecting);
  }
}

export function observeMotion(element: Element, onChange: Listener): () => void {
  if (!targets.size) {
    if (typeof IntersectionObserver !== "undefined")
      observer = new IntersectionObserver(intersections);
    document.addEventListener("visibilitychange", tabChanged);
  }
  let record = targets.get(element);
  if (!record) {
    record = { inView: !observer, listeners: new Set() };
    targets.set(element, record);
    observer?.observe(element);
  }
  record.listeners.add(onChange);
  onChange(record.inView && !document.hidden);
  return () => {
    if (!record.listeners.delete(onChange) || record.listeners.size) return;
    targets.delete(element);
    observer?.unobserve(element);
    if (targets.size) return;
    observer?.disconnect();
    observer = undefined;
    document.removeEventListener("visibilitychange", tabChanged);
  };
}

// Stable React callback ref. Adding the attribute on first entry starts CSS
// animations. Later exits pause them without resetting the animation clock.
export function watchMotion(element: Element | null) {
  if (!element) return;
  return observeMotion(element, (visible) => {
    if (!visible && !element.hasAttribute("data-motion")) return;
    element.setAttribute("data-motion", visible ? "running" : "paused");
  });
}
