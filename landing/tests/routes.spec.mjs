import { expect, test } from "@playwright/test";

test("unknown links yield a real 404 with an accessible path back", async ({ page }) => {
  const response = await page.goto("/not-a-real-route");
  expect(response.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.getByRole("link", { name: "Back to Northstar" }).click();
  await expect(page).toHaveURL("/");
});

test("the study stays out of search results", async ({ page }) => {
  for (const url of ["/study/", "/study/a/", "/study/b/"]) {
    await page.goto(url);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator("link[rel=canonical]")).toHaveCount(0);
  }
});
