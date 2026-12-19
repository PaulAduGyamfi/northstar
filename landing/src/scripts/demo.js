import { jobs } from "../examples.js";
import { goal } from "./events.js";
import { $, $$, effect, motion, reveal } from "./motion.js";

const card = $(".demo-card");
const toggle = $(".tour-pause");
const next = $("[data-next]");
const meter = $(".playhead");
const views = $$(".jobcopy", card);
const panels = $$(".inspect button");
let jobIndex = 0;

// Each timed scene mirrors automatic work. Human decisions hold until the visitor acts.
const story = {
  scan: { tab: 0, label: "Job scan", ms: 3300, next: "match" },
  match: { tab: 0, label: "Queued", ms: 5400, next: "tailor" },
  tailor: { tab: 1, label: "Resume", ms: 4900, next: "fill" },
  fill: { tab: 1, label: "Application", ms: 3600, next: "review" },
  review: { tab: 2, label: "Sample only", action: "Approve", next: "undo" },
  undo: { tab: 2, label: "Undo window", ms: 5200, next: "sent" },
  sent: { tab: 2, label: "Receipt", ms: 4300, next: "reply" },
  reply: { tab: 3, label: "Gmail", ms: 6000, action: "See invite", next: "invite" },
  invite: { tab: 3, label: "Calendar", action: "Confirm invite", next: "brief" },
  brief: { tab: 4, label: "Prep", action: "Replay walkthrough", next: "scan" },
};
let scene = "scan",
  autoplay = true,
  inView = false,
  clock;

export function syncDemo() {
  const run = autoplay && inView && !motion.paused && !document.hidden && !$("dialog").open;
  const playing = autoplay && !motion.paused;
  toggle.setAttribute("aria-label", playing ? "Pause walkthrough" : "Play walkthrough");
  $("use", toggle).setAttribute("href", playing ? "#pause" : "#play");
  toggle.hidden = !story[scene].ms || motion.paused;
  card.classList.toggle("playing", run);
  if (clock) run ? clock.play() : clock.pause();
}
new IntersectionObserver(
  ([entry]) => {
    inView = entry.isIntersecting;
    syncDemo();
  },
  { threshold: 0.45 },
).observe(card);
document.addEventListener("visibilitychange", syncDemo);
$("dialog").addEventListener("close", syncDemo);
toggle.onclick = () => {
  autoplay = !autoplay;
  syncDemo();
};

function inspect(selected) {
  panels.forEach((b) => {
    const open = b === selected && b.getAttribute("aria-expanded") !== "true";
    const content = document.getElementById(b.getAttribute("aria-controls"));
    b.setAttribute("aria-expanded", open);
    content.hidden = !open;
    if (open) reveal(content);
  });
}
panels.forEach((b) => {
  b.onclick = () => inspect(b);
});

export function showScene(name, play = true) {
  clock?.cancel();
  clock = null;
  scene = name;
  const { tab, ms, label, action } = story[name];
  const current = views.find((view) => view.dataset.view === name);
  card.dataset.current = name;
  $(".jobtop", card).hidden = name === "scan";
  views.forEach((view) => {
    view.hidden = view !== current;
  });
  $$(".switch button").forEach((b, i) => {
    b.setAttribute("aria-pressed", tab === i);
  });
  $(".tour-progress").textContent = label;
  $("span", next).textContent = action || "Next";
  inspect();
  if (name === "review") goal("demo_review");
  if (name === "brief") goal("demo_brief");
  if (play && !motion.paused) {
    card.getAnimations({ subtree: true }).forEach((a) => {
      if (a.constructor === Animation) a.cancel();
    });
    effect(
      card,
      [
        { transform: "translateY(26px) rotateX(-13deg) rotateY(-6deg) scale(.95)", opacity: 0.42 },
        { transform: "none", opacity: 1 },
      ],
      580,
    );
    [...current.children].forEach((node, index) => {
      reveal(node, 75 + index * (name === "fill" ? 280 : 65));
    });
    if (name === "match")
      effect(
        $(".score circle:last-child", card),
        [{ strokeDashoffset: 99 }, { strokeDashoffset: 0 }],
        940,
        130,
      );
    if (name === "tailor")
      effect(
        $("mark", current),
        [{ backgroundSize: "0 100%" }, { backgroundSize: "100% 100%" }],
        760,
        300,
      );
  }
  if (ms) {
    const timer = meter.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
      duration: ms,
      fill: "both",
    });
    clock = timer;
    timer.onfinish = () => {
      if (timer === clock) showScene(story[name].next);
    };
  }
  syncDemo();
}
next.onclick = () => showScene(story[scene].next);
$$("[data-scene]").forEach((el) => {
  el.onclick = () => {
    if (el.closest(".jobcopy")) next.focus({ preventScroll: true });
    showScene(el.dataset.scene);
  };
});
showScene("scan", false);

export function openDemo(target) {
  showScene(target === "0" ? "scan" : target, false);
  if (target === "review") inspect(panels[0]);
}

export function changeRole() {
  jobIndex = (jobIndex + 1) % jobs.length;
  const job = jobs[jobIndex];
  for (const root of [$(".match"), $(".jobtop")]) {
    $(".details b, h3", root).textContent = job.title;
    $("small, p", root).textContent = job.company + " · " + job.place;
    $("img", root).src = job.logo;
    $(".score b", root).textContent = job.score;
    $(".score", root).setAttribute("aria-label", job.score + " out of 100 match");
    $(".score circle:last-child", root).setAttribute("stroke-dasharray", job.score + " 100");
  }
  $$("[data-field]", card).forEach((el) => {
    const key = el.dataset.field;
    el.textContent = key === "topic" ? job.focus.toLowerCase() : job[key];
  });
  $$(".excerpt", card).forEach((el) => {
    [...el.children].forEach((child, i) => {
      child.textContent = job.resume[i];
    });
  });
  showScene("scan", false);
  effect($("#mark"), [{ strokeDashoffset: 99 }, { strokeDashoffset: 0 }], 770, 60);
  effect(
    $(".check"),
    [
      { transform: "scale(0)" },
      { transform: "scale(1.2)", offset: 0.63 },
      { transform: "scale(1)" },
    ],
    410,
    310,
  );
}
