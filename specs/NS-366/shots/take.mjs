// Screenshots for NS-366 (never part of the app): opens each page of a running web app with a
// made-up session token (the stand-in API accepts any), at 390 and 1280 wide, and saves PNGs.
// Run: node specs/NS-366/shots/take.mjs <web origin> <out dir> <label> [path ...]
import { createRequire } from "node:module";

// Playwright comes from the machine's global installs, not from this repo's dependencies.
const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");

const [origin = "http://127.0.0.1:3100", out = ".", label = "after", ...paths] =
  process.argv.slice(2);
const pages = paths.length > 0 ? paths : ["/"];
const widths = [390, 1280];
// A fake token in the API's shape (43 base64url characters); the stand-in API never checks it.
const token = "A".repeat(43);

const browser = await chromium.launch();
for (const width of widths) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await context.addCookies([
    { name: "ns_session", value: token, domain: new URL(origin).hostname, path: "/" },
  ]);
  const page = await context.newPage();
  for (const path of pages) {
    await page.goto(origin + path, { waitUntil: "networkidle" });
    const name = path === "/" ? "activity" : path.slice(1).replaceAll("/", "-");
    // The screen as a phone shows it (the dock at the bottom), then the whole page.
    await page.screenshot({ path: `${out}/${label}-${name}-${width}.png` });
    await page.screenshot({ path: `${out}/${label}-${name}-${width}-full.png`, fullPage: true });
    // A page that scrolls sideways fails the phone rule (web.md): say so loudly.
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    if (wide > width) console.log(`SIDEWAYS ${path} at ${width}: ${wide}px`);
  }
  await context.close();
}
await browser.close();
