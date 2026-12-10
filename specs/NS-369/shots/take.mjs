// Screenshots for NS-369 (never part of the app): the company web addresses page against the
// stand-in API, at 390 and 1280 wide, before and after an add, after a refused add, and the
// interview brief's link when no address is saved. Run: node specs/NS-369/shots/take.mjs <origin> <out>
import { createRequire } from "node:module";

const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");

const [origin = "http://127.0.0.1:3100", out = "."] = process.argv.slice(2);
const token = "A".repeat(43);
const browser = await chromium.launch();
for (const width of [390, 1280]) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await context.addCookies([
    { name: "ns_session", value: token, domain: new URL(origin).hostname, path: "/" },
  ]);
  const page = await context.newPage();
  const shot = async (name) => {
    await page.screenshot({ path: `${out}/${name}-${width}.png`, fullPage: true });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    if (wide > width) console.log(`SIDEWAYS ${name} at ${width}: ${wide}px`);
  };
  await page.goto(`${origin}/settings/domains`, { waitUntil: "networkidle" });
  await shot("domains");
  // A refused add: an email service's domain is never one company's own.
  const box = page.getByLabel("Add a web address for Initech Example");
  await box.fill("gmail.com");
  await page.getByRole("button", { name: "Add" }).nth(1).click();
  await page.getByText("shared by many people").waitFor();
  await shot("domains-refused");
  await box.fill("initech.example.com");
  await page.getByRole("button", { name: "Add" }).nth(1).click();
  await page.getByText("Saved the address.").waitFor();
  await page.waitForTimeout(500);
  await shot("domains-added");
  // Put it back so the next width starts from the same list.
  await page
    .getByRole("button", { name: "Remove initech.example.com from Initech Example" })
    .click();
  await page.getByText("Removed the address.").waitFor();
  await page.goto(`${origin}/interviews`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: /^Show the brief/ })
    .first()
    .click();
  await page.locator(".brief").first().waitFor();
  await page
    .getByRole("button", { name: /^Read the company's website/ })
    .first()
    .click();
  const link = page.getByRole("link", { name: "Add the company's web address" });
  await link.waitFor();
  // The screen as it shows, scrolled to the link: a full-page shot puts the dock over it.
  await link.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  await page.screenshot({ path: `${out}/brief-no-address-${width}.png` });
  await context.close();
}
await browser.close();
