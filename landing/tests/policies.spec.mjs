import { expect, test } from "@playwright/test";

const policies = [
  ["Privacy policy", "/privacy/"],
  ["Terms of service", "/terms/"],
];

test("the footer links to readable policies with a contact and a way back", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  for (const [name, path] of policies) {
    const link = page.getByRole("contentinfo").getByRole("link", { name });
    await expect(link).toHaveAttribute("href", path);
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page).toHaveTitle(new RegExp(name));
    await expect(page.locator("main a[href^='mailto:']")).toHaveAttribute("href", /^mailto:hello@/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole("banner").getByRole("link", { name: "Northstar" }).click();
    await expect(page).toHaveURL("/");
  }
});

test("reading either policy on mobile keeps the signup open and the email in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "Get early access", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const email = dialog.getByRole("textbox", { name: "Email address" });
  await email.fill("sample@example.com");
  for (const [name, path] of policies) {
    const link = dialog.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", path);
    const opened = page.waitForEvent("popup");
    await link.click();
    const policy = await opened;
    await expect(policy.getByRole("heading", { level: 1 })).toHaveText(name);
    await policy.close();
    await expect(email).toBeVisible();
    await expect(email).toHaveValue("sample@example.com");
  }
});
