import { role } from "./roles";

// This tab's sample data lives only in memory. Deadlines keep moving across section changes
// and hidden tabs. The undo interval in this sandbox is deliberately shorter than production.
function prepared(id, stage, now) {
  return {
    ...role(id),
    stage,
    updatedAt: now,
    until: null,
    draft: null,
    decision: null,
    read: false,
    sentAt: stage === "sent" ? now : null,
    star: false,
  };
}
function initial() {
  const now = Date.now();
  return {
    now,
    scanStart: now,
    hasScanned: false,
    items: [
      prepared("airbnb", "review", now - 90000),
      { ...prepared("stripe", "sent", now - 3600000), seeded: true },
    ],
    tasks: [],
    paused: false,
    automatic: true,
    night: false,
  };
}
let data = initial();
const subscribers = new Set();
export function subscribe(update) {
  subscribers.add(update);
  return () => subscribers.delete(update);
}
export const snapshot = () => data;
let ticking;
function update(patch) {
  data = { ...data, ...patch };
  for (const notify of subscribers) notify();
  const active = data.scanStart || data.items.some((item) => item.until);
  if (active && !ticking) ticking = setInterval(tick, 250);
  if (!active && ticking) {
    clearInterval(ticking);
    ticking = null;
  }
}
function advance(item, now) {
  // Resolve all elapsed steps even if the visitor left this tab in the background.
  if (!item.until || now < item.until) return item;
  const updatedAt = item.until;
  if (item.stage === "tailor")
    return advance({ ...item, stage: "fill", updatedAt, until: updatedAt + 2400 }, now);
  if (item.stage === "fill" && item.profileOnly && data.automatic && !data.paused)
    return advance(
      { ...item, stage: "undo", automatic: true, updatedAt, until: updatedAt + 10000 },
      now,
    );
  if (item.stage === "undo")
    return { ...item, stage: "sent", updatedAt, sentAt: updatedAt, until: null };
  return { ...item, stage: "review", until: null, updatedAt };
}
function tick() {
  const now = Date.now();
  const items = data.items.map((item) => advance(item, now));
  const done = data.scanStart && now - data.scanStart >= 3600;
  update({ items, now, ...(done ? { scanStart: null, hasScanned: true } : {}) });
}
export function act(id, action, value) {
  const now = Date.now();
  const current = data.items.find((item) => item.id === id);
  if (action === "reset") return update(initial());
  if (action === "scan") return update({ scanStart: now, now });
  if (action === "theme") return update({ night: !data.night });
  if (action === "task")
    return update({
      tasks: data.tasks.includes(id) ? data.tasks.filter((t) => t !== id) : [...data.tasks, id],
    });
  if (action === "pause" || action === "automatic") {
    // Cancelling an outgoing demo application always returns it to review.
    return update({
      ...(action === "pause" ? { paused: !data.paused } : { automatic: value }),
      items: data.items.map((item) =>
        item.stage === "undo" && (action === "pause" || (!value && item.automatic))
          ? { ...item, stage: "review", automatic: false, updatedAt: now, until: null }
          : item,
      ),
    });
  }
  if (action === "prepare" && role(id) && (!current || current.stage === "declined")) {
    const next = { ...prepared(id, "tailor", now), until: now + 2400 };
    return update({ now, items: [next, ...data.items.filter((item) => item.id !== id)] });
  }
  if (!current) return;
  const set = (patch) =>
    update({
      now,
      items: data.items.map((item) => (item === current ? { ...item, ...patch } : item)),
    });
  if (current.stage === "review") {
    if (action === "edit") set({ answer: value });
    if (action === "approve" && !data.paused)
      set({ stage: "undo", until: now + 10000, updatedAt: now });
    if (action === "decline") set({ stage: "declined", updatedAt: now });
  }
  if (action === "undo" && current.stage === "undo" && now < current.until)
    set({ stage: "review", automatic: false, updatedAt: now, until: null });
  if (current.stage === "sent") {
    if (action === "draft") set({ draft: value });
    if (action === "read") set({ read: true });
    if (action === "decide") set({ decision: value });
  }
  if (action === "star" && ["tailor", "fill"].includes(current.stage)) set({ star: !current.star });
}
export function startClock() {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tick();
  });
  tick();
}
