import { changeRole } from "./demo.js";
import { $, $$, effect, motion, reveal } from "./motion.js";
import { sculpture } from "./star.js";

const sky = $("#sky"),
  star = $(".star"),
  gem = $(".gem"),
  world = $(".world"),
  left = $(".match"),
  right = $(".prepared"),
  canvas = $("canvas", gem);

let joy = 0,
  tx = 0,
  ty = 0,
  px = 0,
  py = 0,
  spinAt = -5,
  hot = false,
  draw;
const shadow = $(".shadow");
for (const [x, y, s] of [
  [10, 37, 20],
  [30, 4, 17],
  [15, 72, 25],
  [82, 10, 29],
  [33, 63, 19],
  [66, 38, 26],
  [72, 87, 17],
  [53, 95, 9],
  [39, 27, 35],
  [62, 70, 32],
  [22, 91, 11],
  [85, 64, 13],
  [57, 15, 19],
  [24, 21, 10],
  [90, 22, 17],
  [89, 84, 18],
  [21, 9, 19],
  [37, 82, 19],
  [70, 16, 13],
]) {
  const spot = document.createElement("span");
  spot.className = "flare" + (x === 39 || x === 62 ? " gold" : "");
  spot.style.cssText = "--x:" + x + "%;--y:" + y + "%;--s:" + s + "px;--d:-" + x * 0.262 + "s;";
  $(".lights").append(spot);
}
function resize() {
  const size = Math.max(
    270,
    Math.min(660, Math.round(star.clientWidth * Math.max(devicePixelRatio, 1.35))),
  );
  if (canvas.width !== size) canvas.width = canvas.height = size;
}
let attempted = false;
function boot() {
  if (attempted) return;
  attempted = true;
  resize();
  try {
    draw = sculpture(canvas);
  } catch {}
  if (draw) gem.classList.add("rendered");
}
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  draw = undefined;
  gem.classList.remove("rendered");
});
canvas.addEventListener("webglcontextrestored", () => {
  attempted = false;
});
new ResizeObserver(() => {
  if (draw && !motion.paused) resize();
}).observe(star);

export function renderSky(t, dt) {
  boot();
  px += (tx - px) * (1 - Math.exp(-dt * 7));
  py += (ty - py) * (1 - Math.exp(-dt * 7));
  paint(t);
}
function paint(t) {
  const x = px,
    y = py;
  joy += ((hot ? 1 : 0) - joy) * 0.22;
  const spin = Math.min(1, Math.max(0, (t - spinAt) / 1.28)),
    jump = Math.sin(Math.PI * spin);
  const blink = Math.max(0, Math.cos(t * 1.62 + 0.8)) ** 340;
  draw?.(
    t,
    x,
    y,
    Math.PI * 2 * spin * spin * spin * (10 - 15 * spin + 6 * spin * spin),
    blink,
    joy,
  );
  const swing = Math.sin(t * 1.27);
  gem.style.setProperty(
    "--drift",
    "translate3d(" +
      x * 5 +
      "px," +
      (swing * 9 + y * 4 - jump * 14) +
      "px,0) scale(" +
      (1 + jump * 0.038 + joy * 0.042) +
      ")",
  );
  shadow.style.opacity = 0.9 + swing * 0.09 - jump * 0.24;
  for (const [target, k] of [
    [left, 1],
    [right, -1],
  ]) {
    target.style.setProperty("--shiftx", -x * 11 * k + 6 * Math.sin(t * 0.64 + k) + "px");
    target.style.setProperty("--shifty", y * 6 * k + 7 * Math.sin(1.05 * t + k * 2.1) + "px");
  }
  world.style.setProperty("--sx", -x * 14 + "px");
  world.style.setProperty("--sy", -y * 8 + "px");
}
sky.addEventListener("pointermove", (e) => {
  tx = Math.max(-1, Math.min(1, (e.clientX / sky.clientWidth - 0.5) * 2.4));
  ty = Math.max(-1, Math.min(1, (e.clientY / sky.clientHeight - 0.66) * 2.35));
});
sky.addEventListener("pointerleave", () => {
  tx = ty = 0;
});
star.addEventListener("pointerenter", () => (hot = true));
star.addEventListener("pointerleave", () => (hot = false));
let pending;
function completeSpin() {
  if (!pending) return;
  clearTimeout(pending);
  pending = undefined;
  changeRole();
}
// A navigation during the card flip must use the new role.
export function finishSpin() {
  completeSpin();
  spinAt = -5;
}
function spin() {
  if (motion.paused) {
    changeRole();
    return;
  }
  if (motion.time - spinAt < 1.24) return;
  spinAt = motion.time;
  if (!draw)
    effect(gem, [{ rotate: "0deg" }, { rotate: "360deg" }], 1280, 0, "cubic-bezier(.65,0,.35,1)");
  [left, right].forEach((tile, n) => {
    effect(
      $(".glass", tile),
      [
        { transform: "none", opacity: 1 },
        { transform: "translateY(-19px) scale(.85)", opacity: 0, offset: 0.32 },
        { transform: "translateY(25px) scale(.86)", opacity: 0, offset: 0.46 },
        { transform: "translateY(-4px) scale(1.025)", opacity: 1, offset: 0.83 },
        { transform: "none", opacity: 1 },
      ],
      960,
      n * 80,
      "ease-in-out",
    );
  });
  pending = setTimeout(completeSpin, 405);
  const reachBase = star.offsetWidth;
  for (let k = 0; k < 21; k++) {
    const point = document.createElement("span");
    point.className = "spark";
    $(".burst").append(point);
    const angle = k * 2.4,
      reach = (0.53 + (0.36 * (k % 6)) / 5) * reachBase;
    point.style.width = 9 + 4 * (k % 5) + "px";
    const pos =
      "translate(" +
      Math.cos(angle) * reach * 1.3 +
      "px," +
      Math.sin(angle) * reach * 0.81 +
      "px) ";
    const out = effect(
      point,
      [
        { transform: "scale(0)", opacity: 0 },
        { opacity: 1, transform: pos + "scale(1.15) rotate(40deg)", offset: 0.48 },
        { transform: pos + "translateY(26px) rotate(92deg) scale(.2)", opacity: 0 },
      ],
      860 + k * 11,
      260 + k * 10,
      "ease-out",
    );
    out.onfinish = out.oncancel = () => point.remove();
  }
}
star.addEventListener("click", spin);
$(".more").addEventListener("click", spin);

function entrance() {
  $$(".hero p,.actions").forEach((node, i) => {
    reveal(node, i * 70);
  });
  effect(
    gem,
    [
      { opacity: 0.25, scale: ".78", rotate: "-13deg" },
      { opacity: 1, scale: "1", rotate: "0deg" },
    ],
    800,
  );
  for (const [n, tile] of [left, right].entries()) reveal($(".glass", tile), 180 + n * 90);

  effect($("#mark"), [{ strokeDashoffset: 99 }, { strokeDashoffset: 0 }], 1000, 370);
}
if (!motion.paused) entrance();
