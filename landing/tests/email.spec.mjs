import { expect, test } from "@playwright/test";
import { confirmation } from "../email/confirmation.js";

for (const width of [320, 390, 800]) {
  test(`the confirmation has readable copy without a demo link at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    if (width === 320) await page.route("**/assets/*", (route) => route.abort());
    await page.goto("/");
    await page.setContent(confirmation(baseURL).htmlContent);
    await expect(page.getByRole("heading")).toContainText(/waitlist/);
    await expect(page.getByText(/Thanks for joining/, { exact: false }).last()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (width > 320) {
      expect(
        await page.evaluate(() =>
          Array.from(document.images).every((image) => image.naturalWidth > 0),
        ),
      ).toBe(true);
    }
    await expect(page.locator('a[href*="#demo"]')).toHaveCount(0);
    await expect(page.getByText(/try (the )?demo/i)).toHaveCount(0);
  });
}
