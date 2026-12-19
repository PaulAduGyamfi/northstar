import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

it("reveals both marks together in employer order and respects reduced motion", async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { Requirements } from "./app/career-dna/requirements";
        const jobs = Array.from({length:10}, (_, i) => ({
          rank: i+1, title: "Engineer", company: "Example", matched: 4, missing: 2,
        }));
        createRoot(document.querySelector("main")).render(<Requirements bars={jobs} />);
      `,
      resolveDir: resolve(import.meta.dirname, ".."),
      loader: "tsx",
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
    plugins: [
      {
        name: "offline-link",
        setup(builder) {
          builder.onResolve({ filter: /^next\/link$/ }, ({ path }) => ({
            path,
            namespace: "mock",
          }));
          builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: 'export default "a"',
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, reducedMotion: "no-preference" });
    page.setDefaultTimeout(5000);
    // Freeze the entrance so the assertions don't depend on the speed of the runner.
    await page.setContent(`<!doctype html><style>
      main { width: 1000px; }
      rect { animation-play-state: paused !important; }
    </style><main></main>`);
    for (const file of bundle.outputFiles) {
      if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
    }
    const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"));
    if (!script) throw Error("Missing chart bundle");
    await page.addScriptTag({ content: script.text });
    await page.waitForSelector('[data-motion="running"] g[data-selected]:nth-of-type(10)', {
      state: "attached",
    });
    const marks = page.locator("g[data-selected] rect");
    const timing = await marks.evaluateAll((rects) =>
      rects.map((rect) => {
        const animation = rect.getAnimations()[0];
        const delay = animation?.effect?.getTiming().delay;
        if (!animation || delay === undefined) throw Error("Missing bar entrance");
        animation.currentTime = delay + 200;
        const early = Number(getComputedStyle(rect).opacity);
        animation.currentTime = delay + 500;
        const later = Number(getComputedStyle(rect).opacity);
        return {
          delay,
          early,
          later,
          clip: getComputedStyle(rect).clipPath,
          width: rect.getBoundingClientRect().width,
        };
      }),
    );
    expect(timing.map((t) => t.delay)).toEqual(
      Array.from({ length: 20 }, (_, i) => Math.floor(i / 2) * 40),
    );
    expect(timing.every((t) => t.width === 20 && t.clip.includes("fill-box"))).toBe(true);
    // Leave room for a gradual entrance before accelerating through the middle.
    expect(
      timing.every(({ early, later }) => early > 0 && early < 0.35 && later > 0.65 && later < 1),
    ).toBe(true);
    expect(timing[0]?.clip).not.toBe(timing[1]?.clip);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(
      await marks.evaluateAll((rects) =>
        rects.every(
          (rect) =>
            rect.getAnimations().length === 0 &&
            getComputedStyle(rect).clipPath === "none" &&
            getComputedStyle(rect).opacity === "1",
        ),
      ),
    ).toBe(true);
  } finally {
    await browser.close();
  }
}, 30000);
