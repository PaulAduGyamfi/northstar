import { $, $$, motion, reducedMotion, reveal } from "./motion.js";
import { bindPanels } from "./panels.js";

bindPanels();

const stage = $(".sculpture");
const toggle = $(".motion");
function pause(paused) {
  motion.paused = paused;
  document.documentElement.classList.toggle("allow-motion", reducedMotion.matches && !paused);
  document.documentElement.classList.toggle("rest", paused);
  toggle.setAttribute("aria-label", paused ? "Play animations" : "Pause animations");
  $("use", toggle).setAttribute("href", paused ? "#play" : "#pause");
  if (paused) {
    stage.style.removeProperty("--dx");
    stage.style.removeProperty("--dy");
  }
}
pause(reducedMotion.matches);
reducedMotion.addEventListener("change", () => pause(reducedMotion.matches));
toggle.onclick = () => pause(!motion.paused);
const observe = new IntersectionObserver((entries) => {
  for (const entry of entries) entry.target.classList.toggle("away", !entry.isIntersecting);
});
for (const section of $$(".intro,.deck")) observe.observe(section);
stage.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || motion.paused) return;
  const r = stage.getBoundingClientRect();
  stage.style.setProperty("--dx", ((e.clientX - r.left) / r.width - 0.5) * 26 + "px");
  stage.style.setProperty("--dy", ((e.clientY - r.top) / r.height - 0.5) * 20 + "px");
});
stage.onpointerleave = () => {
  stage.style.removeProperty("--dx");
  stage.style.removeProperty("--dy");
};

const viewer = $("#viewer");
const viewport = $(".viewport", viewer);
const full = $("img", viewer);
const zoom = $(".zoom", viewer);
let focus;
function magnify(on) {
  viewport.classList.toggle("enlarge", on);
  zoom.textContent = on ? "Fit to screen" : "Zoom in";
  // The marked control stays in view even on a narrow phone.
  viewport.scrollLeft = on ? (full.clientWidth * focus[0]) / 100 - viewport.clientWidth / 2 : 0;
  viewport.scrollTop = on ? (full.clientHeight * focus[1]) / 100 - viewport.clientHeight / 2 : 0;
}
function inspect(chapter, detail) {
  const source = $("img", chapter);
  $("#viewer-title").textContent = chapter.dataset.screen;
  focus = chapter.dataset.focus.split(",").map(Number);
  full.width = source.width;
  full.height = source.height;
  full.style.setProperty("--original", source.getAttribute("width") + "px");
  full.style.aspectRatio = source.getAttribute("width") + " / " + source.getAttribute("height");
  full.alt = source.alt;
  full.src = source.src;
  viewer.showModal();
  magnify(detail);
}
zoom.onclick = full.onclick = () => magnify(!viewport.classList.contains("enlarge"));
viewer.onclick = (e) => {
  if (e.target === viewer || e.target.closest(".dismiss")) viewer.close();
};
viewer.addEventListener("close", () => magnify(false));

function select(chapter, animate) {
  const deck = chapter.closest(".deck");
  const changed = chapter.hidden;
  for (const panel of $$(".chapter", deck)) panel.hidden = panel !== chapter;
  for (const link of $$("[data-choose]", deck)) {
    if (link.dataset.choose === chapter.id) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  }
  if (animate && changed) {
    $("img", chapter).loading = "eager";
    reveal($(".explain", chapter));
    reveal($(".screen", chapter), 60);
  }
}

function scrollToDeck(deck) {
  deck.scrollIntoView({ behavior: motion.paused ? "instant" : "smooth" });
}

function jump(id) {
  const chapter = document.getElementById(id);
  if (!chapter?.matches(".chapter")) return;
  select(chapter, true);
  scrollToDeck(chapter.closest(".deck"));
}
for (const deck of $$(".deck")) {
  const steps = $$("[data-choose]", deck);
  select($(".chapter", deck), false);
  deck.classList.add("ready");
  for (const [index, button] of steps.entries()) {
    button.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      const chapter = document.getElementById(button.dataset.choose);
      select(chapter, true);
      history.replaceState(null, "", button.hash);
      const top = deck.getBoundingClientRect().top;
      if (top < 0 || top > innerHeight * 0.15) scrollToDeck(deck);
    };
    button.onkeydown = (e) => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const next = steps[(index + (e.key === "ArrowLeft" ? -1 : 1) + steps.length) % steps.length];
      next.focus({ preventScroll: true });
      next.click();
    };
  }
  for (const chapter of $$(".chapter", deck)) {
    const image = $("img", chapter);
    const capture = $(".capture", chapter);
    const mode = $("[data-mode]", chapter);
    const markLoaded = () => capture.removeAttribute("aria-busy");
    image.addEventListener("load", markLoaded);
    image.addEventListener("error", markLoaded);
    if (!image.complete) capture.setAttribute("aria-busy", "true");
    mode.onclick = () => {
      const dark = mode.getAttribute("aria-pressed") !== "true";
      mode.setAttribute("aria-pressed", String(dark));
      capture.href = "/assets/product/" + capture.dataset.file + (dark ? "-dark" : "") + ".webp";
      image.src = capture.href;
      if (!image.complete) capture.setAttribute("aria-busy", "true");
      reveal(image);
    };
    $("[data-expand]", chapter).onclick = () => inspect(chapter, false);
    $("[data-detail]", chapter).onclick = () => inspect(chapter, true);
    capture.onclick = (e) => {
      e.preventDefault();
      inspect(chapter, !!e.target.closest(".pin"));
    };
  }
}
for (const link of $$("[data-jump]")) {
  link.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const id = link.dataset.jump;
    history.pushState(null, "", "#" + id);
    jump(id);
    $('[data-choose="' + id + '"]').focus({ preventScroll: true });
  };
}
window.addEventListener("hashchange", () => jump(location.hash.slice(1)));
jump(location.hash.slice(1));
