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
  for (const entry of pages) {
    // A path ending in "#peek" opens the first row's peek drawer before the shot, and "#brief"
    // presses the first "Show the brief" (NS-283).
    const peek = entry.endsWith("#peek");
    const brief = entry.endsWith("#brief");
    const path = peek || brief ? entry.slice(0, entry.lastIndexOf("#")) : entry;
    await page.goto(origin + path, { waitUntil: "networkidle" });
    if (peek) {
      await page.locator(".row-link").first().click();
      await page.locator("dialog.peek[open] h2").waitFor();
      await page.waitForTimeout(400);
    }
    if (brief) {
      await page
        .getByRole("button", { name: /^Show the brief/ })
        .first()
        .click();
      await page.locator(".brief").first().waitFor();
      await page.waitForTimeout(300);
    }
    const base = path === "/" ? "activity" : path.slice(1).replace(/[/?=&]/g, "-");
    const name = peek ? `${base}-peek` : brief ? `${base}-brief` : base;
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
