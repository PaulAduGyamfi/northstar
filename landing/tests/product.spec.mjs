import { expect, test } from "@playwright/test";

test("visitors can explore real screens, enlarge a detail and join from Product", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.locator('header a[href="/product/"]').click();
  await expect(page).toHaveURL(/\/product\/$/);
  await page.getByRole("button", { name: "Pause animations" }).click();
  await expect(page.getByRole("button", { name: "Play animations" })).toBeVisible();
  await page.locator('.portal[data-jump="review"]').click();
  const shot = page.locator("#features .chapter:not([hidden])");
  await expect(shot).toHaveAttribute("id", "review");
  await expect(shot.locator("img")).toHaveAttribute("src", /approvals\.webp/);
  await shot.locator("[data-mode]").click();
  await expect(shot.locator("img")).toHaveAttribute("src", /approvals-dark\.webp/);
  await shot.locator("[data-detail]").click();
  const viewer = page.locator("#viewer");
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", /approvals-dark\.webp/);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(shot.locator("[data-detail]")).toBeFocused();
  for (const chapter of [
    "find",
    "prepare",
    "review",
    "replies",
    "interview",
    "career-dna",
    "growth",
  ]) {
    await page.locator('[data-choose="' + chapter + '"]').click();
    const img = page.locator("#" + chapter + " img");
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el) => el.naturalWidth)).toBeGreaterThan(1000);
  }
  await page.locator("header [data-panel=join]").click();
  await page.route("**/api/waitlist", (route) => route.fulfill({ json: { ok: true } }));
  await page.getByLabel("Email address").fill("tour@example.com");
  await page.locator("dialog form button").click();
  await expect(page.getByRole("dialog")).toContainText("You’re on the list!");
  await page.getByRole("link", { name: "Explore the demo" }).click();
  await expect(page).toHaveURL(/\/demo\/$/);
  expect(errors).toEqual([]);
});

test("the mobile tour respects reduced motion and supports touch navigation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/product/");
  await expect(page.getByRole("button", { name: "Play animations" })).toBeVisible();
  for (const width of [320, 390, 768, 900, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Career DNA" }).click();
  await expect(page.locator("#career")).toBeInViewport();
  await page.locator("[data-choose=growth]").click();
  await page.locator("#growth [data-expand]").click();
  await expect(page.locator("#viewer")).toBeVisible();
  await page.locator("#viewer .dismiss").click();
  await expect(page.locator("#viewer")).toBeHidden();
});

test("a shared step opens directly and visitors can keep going without scrolling back", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/product/#review");
  const review = page.locator("[data-choose=review]");
  await expect(review).toHaveAttribute("aria-current", "step");
  await expect(review).toBeInViewport();
  await review.press("ArrowLeft");
  await expect(page.locator("[data-choose=prepare]")).toBeFocused();
  await expect(page.locator("#prepare")).toBeVisible();
  await page.locator("#prepare .continue").click();
  await expect(review).toBeFocused();
  await expect(page).toHaveURL(/#review$/);
  await page.locator("#review .pin").click();
  await expect(page.locator(".viewport.enlarge")).toBeVisible();
  await page.getByRole("button", { name: "Fit to screen" }).click();
  await expect(page.locator(".viewport.enlarge")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator("[data-choose=interview]").click();
  await page.locator("#interview .continue").click();
  await expect(page.locator("[data-choose=career-dna]")).toBeFocused();
  await expect(page.locator("#career-dna")).toBeInViewport();
  await page.getByRole("link", { name: "Try it yourself in Career DNA" }).click();
  await expect(page.getByRole("heading", { name: "Career DNA" })).toBeVisible();
  await page.getByRole("link", { name: "Exit demo" }).click();
  await expect(page).toHaveURL(/\/product\/#career-dna$/);
  await expect(page.locator("#career-dna")).toBeInViewport();
});
