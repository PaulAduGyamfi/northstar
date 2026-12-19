import { expect, test } from "@playwright/test";

const button = (scope, name) => scope.getByRole("button", { name, exact: true });

test("the old headline parameter keeps version A and both CTAs offer signup and a demo", async ({
  page,
}) => {
  await page.goto("/?headline=b");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /Your job search,\s*on autopilot\./,
  );
  const dialog = page.getByRole("dialog", { name: "Get early access" });
  await button(page.locator("header"), "Join the waitlist").click();
  await expect(dialog.locator('article.join input[type="email"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await button(page, "Get early access").click();
  await dialog.getByRole("link", { name: "Explore the demo" }).click();
  await expect(page).toHaveURL(/\/demo\/$/);
  await expect(page.getByRole("heading", { name: "Your activity" })).toBeVisible();
  await page.getByRole("link", { name: "See all your jobs" }).click();
  await expect(page.getByRole("heading", { name: "Browse jobs" })).toBeVisible();
});

test("one role goes from the scan to a personalized interview brief", async ({ page }) => {
  await page.goto("/");
  await button(page, "Spin the star").click();
  await expect(page.locator(".match")).toContainText("Spotify");
  await page.locator("header").getByRole("link", { name: "How it works" }).click();
  await expect(page.locator("#demo")).toBeFocused();
  await expect(page.locator(".demo-card")).toBeInViewport();
  const card = page.locator(".demo-card");
  const view = card.locator(".jobcopy:visible");
  const advance = () => card.locator("[data-next]").click();
  await button(card, "Pause walkthrough").click();
  await expect(view).toContainText("Checking for jobs");
  await advance();
  await expect(card.locator("h3")).toHaveText("UX Researcher");
  await expect(view).toContainText("LinkedIn alert in Gmail");
  await advance();
  await expect(view.locator("mark")).toHaveText("18 user interviews");
  await advance();
  await expect(view).toContainText("Filling in the form");
  await advance();
  await button(view, "Open the resume").click();
  await expect(view.locator("mark")).toHaveText("18 user interviews");
  await button(view, "Show the answers").click();
  await expect(view).toContainText("Spotify");
  await button(card, "Approve").click();
  await button(view, "Undo approval").click();
  await button(card, "Approve").click();
  await advance();
  await expect(view).toContainText("receipt confirmed");
  await advance();
  await expect(view).toContainText("They want to interview you");
  await button(card, "See invite").click();
  await expect(view).toContainText("Calendar invite from Spotify");
  await button(card, "Confirm invite").click();
  await expect(view).toContainText("Interview brief");
  await expect(view).toContainText("18 user interviews");
  await button(card, "Replay walkthrough").click();
  await expect(view).toContainText("Checking for jobs");
});

test("timed work advances automatically and waits for human approval", async ({ page }) => {
  await page.goto("/#demo");
  const card = page.locator(".demo-card");
  await expect(card).toHaveAttribute("data-current", "match", { timeout: 10000 });
  await page.locator('.switch [data-scene="tailor"]').click();
  await expect(card).toHaveAttribute("data-current", "review", { timeout: 14000 });
  await expect(card.locator(".tour-pause")).toBeHidden();
  await expect(button(card, "Approve")).toBeVisible();
});

test.describe("mobile with reduced motion", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });

  test("motion starts paused and the star still changes the example", async ({ page }) => {
    await page.goto("/");
    await expect(button(page, "Play animations")).toHaveCount(2);
    await expect(button(page, "Get early access")).toBeInViewport();
    await page.locator(".star").tap();
    await expect(page.locator(".match")).toContainText("Spotify");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test("the menu opens FAQ and navigates to interactive Career DNA", async ({ page }) => {
    await page.goto("/");
    const menu = button(page, "Menu");
    const dialog = page.getByRole("dialog");
    await menu.tap();
    await dialog.getByRole("link", { name: "FAQ" }).tap();
    await dialog.getByText("Can I review applications first?").tap();
    await expect(dialog.getByText(/review each application/)).toBeVisible();
    await button(dialog, "Close").tap();
    await menu.tap();
    await dialog.getByRole("link", { name: "Career DNA" }).tap();
    await expect(dialog).toBeHidden();
    const research = button(page, "Research");
    await expect(research).toBeInViewport();
    await research.tap();
    await expect(research).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#example")).toContainText("Interviewed 18 users");
  });
});

test("the image fallback stays interactive without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.includes("webgl") ? null : getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  const image = page.locator(".gem img");
  await expect(image).toHaveCSS("opacity", "1");
  await expect.poll(() => image.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await page.locator(".star").click();
  await expect(page.locator(".match")).toContainText("Spotify");
  await button(page.locator("#sky"), "Pause animations").click();
  await expect(button(page, "Play animations")).toHaveCount(2);
});

test("early access saves to local D1, tolerates retries, and rejects invalid email", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Get early access").click();
  const dialog = page.getByRole("dialog");
  const submit = button(dialog, "Join the waitlist");
  const input = dialog.getByRole("textbox", { name: "Email address" });
  await input.fill("bad@localhost");
  await submit.click();
  await expect(dialog.getByRole("status")).toContainText("Check your email");
  await input.fill("local-test@example.com");
  await submit.click();
  await expect(dialog.getByRole("heading")).toHaveText("You’re on the list!");
  await expect(input).toBeHidden();
  const repeat = await page.request.post("/api/waitlist", {
    headers: { Origin: new URL(page.url()).origin },
    data: { email: "Local-Test@example.com" },
  });
  expect(repeat.ok()).toBeTruthy();
  expect(await repeat.json()).toEqual({ ok: true });
});
