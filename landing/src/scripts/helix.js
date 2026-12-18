import { evidence } from "../examples.js";
import { $, $$, motion, reveal } from "./motion.js";

const helix = $("#helix"),
  ctx = helix.getContext("2d");
let w,
  h,
  sweep = 0,
  seek = 0,
  hue,
  frequency,
  skill = 0;
const colorSets = [
  ["#14c7fe", "#5184ff", "#964fff", "#fa5acb", "#ffb65f"],
  ["#9657ff", "#339cff", "#38e6d1", "#418eff", "#9558ff"],
  ["#ffa151", "#ff6ca9", "#ac5aff", "#4a7dff", "#7ce7fc"],
];
function palette() {
  if (!ctx) return;
  hue = ctx.createLinearGradient(0, 0, w, 0);
  colorSets[skill].forEach((col, i) => {
    hue.addColorStop(i * 0.25, col);
  });
}
function fit() {
  if (!ctx) return;
  const dpr = Math.min(devicePixelRatio, 1.5);
  w = helix.clientWidth;
  h = helix.clientHeight;
  helix.width = w * dpr;
  helix.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  frequency = (w < 650 ? 2.82 : 4.28) * Math.PI;
  palette();
  drawHelix(motion.time);
}
export function drawHelix(t) {
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  const drift = t * 0.66;
  sweep += (seek - sweep) * 0.085;
  const phase = drift + sweep + 0.6;
  const half = h * 0.5;
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = hue;
  ctx.fillStyle = hue;
  ctx.lineCap = "round";
  const amplitude = (x) => (0.53 + 0.47 * Math.sin(x * Math.PI)) * h * 0.345;
  const position = (x, a, frac) =>
    half +
    Math.sin(a + frac * 0.216) * (amplitude(x) + h * 0.055 * frac * Math.sin(14 * x - t * 0.81)) +
    h * 0.028 * Math.sin(6 * x + t * 0.41);
  for (let k = 0; k < 150; k++) {
    const x = (k * 0.618 + drift * 0.012) % 1,
      y = (Math.cos(k * 28.9) * 0.39 + 0.5) * h + 6 * Math.cos(3 * k + t);
    ctx.globalAlpha = (0.5 + 0.48 * Math.sin(k * 24 + t)) * 0.65;
    ctx.beginPath();
    ctx.arc(x * w, y, 1.3 - (0.9 * (k % 7)) / 7, 0, 6.284);
    ctx.fill();
  }
  const bars = w < 700 ? 26 : 64;
  for (let k = 0; k < bars; k++) {
    const x = (k + 0.5) / bars,
      a = x * frequency + phase;
    const y1 = position(x, a, 0),
      y2 = position(x, a + Math.PI, 0);
    ctx.globalAlpha = 0.33 + Math.abs(Math.sin(a)) * 0.36;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(w * x, y1);
    ctx.lineTo(w * x, y2);
    ctx.stroke();
    for (const y of [y1, y2]) {
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(w * x, y, 2.5, 0, 6.29);
      ctx.fill();
      ctx.globalAlpha = 0.12;
      ctx.beginPath();
      ctx.arc(w * x, y, 6, 0, 6.29);
      ctx.fill();
    }
  }
  for (const offset of [0, Math.PI]) {
    for (let k = -10; k <= 10; k++) {
      const u = k / 10;
      ctx.beginPath();
      for (let n = 0; n <= 164; n++) {
        const x = n / 164;
        ctx.lineTo(x * w, position(x, x * frequency + phase + offset, u));
      }
      if (!k) {
        for (const [thickness, strength] of [
          [65, 0.026],
          [42, 0.042],
          [26, 0.072],
          [14, 0.11],
          [6, 0.16],
        ]) {
          ctx.lineWidth = thickness;
          ctx.globalAlpha = strength;
          ctx.stroke();
        }
      }
      ctx.lineWidth = k === 0 ? 2.6 : 1;
      ctx.globalAlpha = k === 0 ? 0.92 : 0.17 + 0.4 * (1 - Math.abs(u));
      ctx.stroke();
    }
    for (let k = 0; k < 6; k++) {
      const x = ((k + 0.8) / 6 + t * 0.08 + offset / 4) % 1;
      const cx = x * w,
        cy = position(x, x * frequency + phase + offset, 0);
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 10, 1, 0, 0, 6.29);
      ctx.ellipse(cx, cy, 1, 9, 0, 0, 6.29);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(cx, cy, 2.4, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = hue;
    }
  }
}
function highlight(i) {
  skill = i;
  $$(".dna-tabs button").forEach((el, k) => {
    el.setAttribute("aria-pressed", i === k);
  });
  $("#example").textContent = evidence[i];
  seek = i * 2.3;
  if (motion.paused) sweep = seek;
  palette();
  drawHelix(motion.time);
}
fit();
new ResizeObserver(fit).observe(helix);
helix.onpointermove = (e) => {
  seek = skill * 2.3 + 3.6 * (e.offsetX / w - 0.5);
};
helix.onpointerleave = () => {
  seek = skill * 2.3;
};
$$("[data-skill]").forEach((b, n) => {
  b.onclick = () => {
    highlight(n);
    reveal($("#example"));
  };
});
