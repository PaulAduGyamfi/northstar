import { expect, test } from "@playwright/test";

test("ordinary visits, declining and uninvited study links never send metrics", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/study")) requests.push(req.url());
  });
  await page.goto("/study/");
  await page.getByRole("link", { name: "Skip the study" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("button", { name: "Get early access" }).click();
  await page.goto("/study/b/");
  await page.getByRole("link", { name: "Try the demo" }).click();
  expect(requests).toEqual([]);
});

test("participants stay on one headline, count once and can leave without losing access", async ({
  page,
}) => {
  const goals = [];
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route("**/api/study", async (route) => {
    const request = route.request();
    goals.push(request.headers()["x-goal"]);
    expect(request.postData()).toBeNull();
    expect(request.headers()["x-headline"]).toMatch(/^[AB]$/);
    await route.fulfill({ status: 204 });
  });
  await page.goto("/study/");
  await page.getByRole("button", { name: "Take part" }).click();
  await expect(page).toHaveURL(/\/study\/[ab]\/$/);
  const url = page.url();
  const arm = url.endsWith("/b/") ? "B" : "A";
  // Wait for the first visit before reloading. A URL change can precede the request
  // reaching Playwright, even when the tab has already marked it as counted.
  await expect.poll(() => goals).toEqual(["visit"]);
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(page.locator("h1")).toContainText(arm === "A" ? "on autopilot." : "on your terms.");
  await page.getByRole("button", { name: "Get early access" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Get early access" }).click();
  await expect.poll(() => goals).toEqual(["visit", "waitlist_open"]);
  await page.route("**/api/waitlist", async (route) => {
    expect(route.request().headers()["x-headline"]).toBe(arm);
    await route.fulfill({ json: { ok: true } });
  });
  await page.getByLabel("Email address").fill("reader@example.com");
  await page.getByRole("dialog").getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByRole("dialog")).toContainText("You’re on the list!");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Leave study" }).click();
  await expect(page).toHaveURL("/");
  await page.goto(url);
  await page.getByRole("link", { name: "Try the demo" }).click();
  expect(goals).toEqual(["visit", "waitlist_open"]);
});

test("skipping after enrollment removes the assignment from the next signup", async ({ page }) => {
  await page.route("**/api/study", (route) => route.fulfill({ status: 204 }));
  await page.goto("/study/");
  await page.getByRole("button", { name: "Take part" }).click();
  await expect(page).toHaveURL(/\/study\/[ab]\/$/);
  const original = page.url();
  await page.goto("/study/");
  await page.getByRole("link", { name: "Skip the study" }).click();
  await expect(page).toHaveURL("/");
  await page.goto(original);
  const sent = [];
  await page.route("**/api/study", (route) => {
    sent.push(route.request().headers()["x-goal"]);
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/waitlist", (route) => {
    sent.push(route.request().headers()["x-headline"]);
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole("button", { name: "Get early access" }).click();
  await page.getByLabel("Email address").fill("reader@example.com");
  await page.getByRole("dialog").getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByRole("dialog")).toContainText("You’re on the list!");
  expect(sent).toEqual([undefined]);
});
