import { openDemo, syncDemo } from "./demo.js";
import { goal } from "./events.js";
import { drawHelix } from "./helix.js";
import { $, $$, motion, reducedMotion } from "./motion.js";
import { finishSpin, renderSky } from "./sky.js";
import "./waitlist.js";

const sky = $("#sky"),
  dna = $("#dna"),
  demo = $("#demo"),
  modal = $("dialog");
const visible = new Set();
let last = -1,
  frame = 0;

function animate(now) {
  frame = 0;
  if (document.hidden || motion.paused || (!visible.has(sky) && !visible.has(dna))) return;
  // Limit canvas work on high refresh displays while keeping the preview's timing.
  if (now - last >= 1000 / 36) {
    const dt = last < 0 ? 0 : Math.min(0.06, (now - last) / 1000);
    last = now;
    motion.time += dt;
    if (visible.has(sky)) renderSky(motion.time, dt);
    if (visible.has(dna)) drawHelix(motion.time);
  }
  frame = requestAnimationFrame(animate);
}
function wake() {
  if (frame || motion.paused || document.hidden) return;
  last = -1;
  frame = requestAnimationFrame(animate);
}
const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) visible.add(target);
    else visible.delete(target);
    if (target === sky) sky.classList.toggle("offscreen", !isIntersecting);
    if (target === demo) demo.classList.toggle("on", isIntersecting);
  }
  wake();
});
for (const node of [sky, demo, dna]) observer.observe(node);
document.addEventListener("visibilitychange", wake);

function setMotion(on) {
  motion.paused = !on;
  document.documentElement.classList.toggle("rest", !on);
  for (const button of $$(".motion")) {
    button.setAttribute("aria-label", on ? "Pause animations" : "Play animations");
    $("use", button).setAttribute("href", on ? "#pause" : "#play");
  }
  if (on) wake();
  else {
    finishSpin();
    // Settle any one-off entrances and bursts. The CSS and canvas loops pause separately.
    for (const area of [sky, dna])
      for (const a of area.getAnimations({ subtree: true }))
        if (a.constructor === Animation) a.cancel();
    if ($(".rendered")) renderSky(motion.time, 0);
  }
  syncDemo();
}
setMotion(!reducedMotion.matches);
reducedMotion.onchange = () => setMotion(!reducedMotion.matches);
$$(".motion").forEach((b) => {
  b.addEventListener("click", () => setMotion(motion.paused));
});

function openPanel(name) {
  for (const panel of $$("article", modal)) {
    panel.hidden = $("h2", panel).id !== name + "-title";
  }
  modal.setAttribute("aria-labelledby", name + "-title");
  if (!modal.open) modal.showModal();
  else $(".dismiss").focus();
  syncDemo();
}
modal.addEventListener("click", (e) => {
  if (e.target === modal || e.target.closest(".dismiss")) modal.close();
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("button,a");
  if (!el) return;
  const { panel, show } = el.dataset;
  if (panel) {
    e.preventDefault();
    if (panel === "join") goal("waitlist_open");
    openPanel(panel);
    return;
  }
  if (show !== undefined) {
    e.preventDefault();
    if (modal.open) modal.close();
    finishSpin();
    goal("demo_open");
    openDemo(show);
    demo.focus({ preventScroll: true });
    demo.scrollIntoView({ behavior: motion.paused ? "instant" : "smooth" });
  } else if (el.closest(".links")) {
    modal.close();
  }
});
