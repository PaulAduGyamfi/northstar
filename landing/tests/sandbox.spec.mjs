import { expect, test } from "@playwright/test";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const link = (scope, name) => scope.getByRole("link", { name, exact: typeof name === "string" });

test("the Activity sky spins, pauses independently and stays still with reduced motion", async ({
  page,
}) => {
  await page.goto("/demo/?view=activity");
  const sky = page.locator(".activity-sky");
  const spin = button(page, "Spin Northstar");
  const animationStates = () =>
    sky.evaluate((el) => [
      ...new Set(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a instanceof CSSAnimation)
          .map((a) => a.playState),
      ),
    ]);
  await expect(spin).toBeVisible();
  await expect.poll(animationStates).toEqual(["running"]);
  await spin.press("Enter");
  await expect(sky.locator(".sky-gem")).toHaveAttribute("data-spinning", "true");
  await button(page, "Pause sky animation").click();
  await expect.poll(animationStates).toEqual(["paused"]);
  await expect(link(page, /Automatic sending on/)).toBeVisible();
  await button(page, "Dark mode").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(animationStates).toEqual(["paused"]);
  await button(page, "Resume sky animation").click();
  await expect.poll(animationStates).toEqual(["running"]);

  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animationStates).toEqual([]);
  await expect(spin).toBeHidden();
  await expect(button(page, "Pause sky animation")).toBeHidden();
  await expect(link(page, "See progress")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await link(page, "See progress").click();
  await expect(page.getByRole("heading", { name: "Applications" })).toBeVisible();
  await expect(button(page, "Live")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".live-mark")).toHaveCount(1);
  await expect(page.locator(".live-total")).toHaveText("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await link(page.locator(".live-stage"), /Airbnb/).click();
  await expect(page.getByRole("heading", { name: "Design Engineer" })).toBeVisible();
});

test("Activity links open the matching sample lists, review and sending controls", async ({
  page,
}) => {
  await page.goto("/demo/");
  const home = link(page, "Activity");
  const counts = page.getByRole("region", { name: "At a glance" });
  await link(counts, /Strong matches/).click();
  await expect(link(page, "Not applied")).toHaveAttribute("aria-current", "page");
  await home.click();
  await link(counts, /In queue/).click();
  await expect(button(page, "Preparing")).toHaveAttribute("aria-pressed", "true");
  await expect(link(page, /Stripe/)).toHaveCount(0);
  await home.click();
  await link(counts, /Sent/).click();
  await expect(button(page, "Sent")).toHaveAttribute("aria-pressed", "true");
  await expect(link(page, /Stripe/)).toBeVisible();
  await expect(link(page, /Airbnb/)).toHaveCount(0);
  await home.click();
  await link(page, "Start review").click();
  await expect(button(page, "Approve")).toBeEnabled();
  await home.click();
  await link(page, /Automatic sending on/).click();
  await button(page, "Pause sending").click();
  await home.click();
  await expect(link(page.locator(".activity-command"), /Sending paused/)).toBeVisible();
  await link(counts, /Needs review/).click();
  await expect(button(page, "Approve")).toBeDisabled();
});

test("Activity and Live follow a sample approval through sending without a reload", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/demo/");
  await link(page, "Start review").click();
  await button(page, "Approve").click();
  await link(page, "Activity").click();
  await expect(link(page, /In queue/)).toContainText("1");
  await expect(link(page, "See progress")).toHaveAttribute("data-working", "true");
  await link(page, "See progress").click();
  await expect(page.locator(".live-total")).toHaveText("1");
  await expect(page.locator('.live-mark[data-tone="sending"]')).toHaveCount(1);
  await page.clock.fastForward(10500);
  await expect(page.locator(".live-total")).toHaveText("0");
  await expect(page.locator(".live-mark")).toHaveCount(0);
  await link(page, "Activity").click();
  await expect(link(page, "See progress")).toHaveAttribute("data-working", "false");
  await expect(link(page.getByRole("region", { name: "At a glance" }), /Sent/)).toContainText("2");
});

test("a chosen job stays connected through review, sent materials, reply and interview without API access", async ({
  page,
}) => {
  test.setTimeout(45000);
  const unexpected = [];
  page.on("pageerror", (err) => unexpected.push(err.message));
  await page.goto("/product/");
  await expect(page.locator('main a[href="/demo/"]')).toBeVisible();
  await page.clock.install();
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (
      req.method() !== "GET" ||
      url.origin !== new URL(page.url()).origin ||
      !/^\/(demo|assets)\//.test(url.pathname)
    )
      unexpected.push(req.method() + " " + url.pathname);
  });
  await link(page.locator("main"), "Try the demo").click();
  await expect(page).toHaveURL(/\/demo\/$/);
  await expect(page.getByText(/Nothing is sent/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your activity" })).toBeVisible();
  await link(page, "Jobs").click();
  const input = page.getByRole("searchbox");
  await input.fill("s");
  await expect(page.locator(".job-list-item").first()).toBeVisible();
  await input.fill("spotify");
  await expect(page.locator(".job-list-item")).toHaveCount(1);
  await page.getByText("Why this match").click();
  await expect(page.getByText(/Must-haves/)).toBeVisible();
  await link(page, "UX Researcher").click();
  await expect(page.getByRole("heading", { name: "Job description" })).toBeVisible();
  await button(page, /Prepare an application/).click();
  await expect(page.getByRole("heading", { name: "Tailoring your resume" })).toBeVisible();
  await page.clock.fastForward(2500);
  await expect(page.getByRole("heading", { name: "Filling in the form" })).toBeVisible();
  await page.clock.fastForward(2500);
  await link(page, "Review application").click();
  await button(page, "Open the resume").click();
  await expect(page.getByRole("region", { name: "Sample resume" })).toContainText(
    "18 user interviews",
  );
  await expect(page.getByText(/isn't saved, so it can't be shown/)).toBeHidden();
  await button(page, "Show the answers").click();
  await button(page, "Edit").click();
  const answer = "I want to help listeners discover new music.";
  await page.getByRole("textbox").fill(answer);
  await button(page, "Save the edit").click();
  await button(page, "Approve").click();
  await button(page, "Undo approval").click();
  await button(page, "Show the answers").click();
  await expect(page.getByText(answer)).toBeVisible();
  await button(page, "Approve").click();
  await page.clock.fastForward(10500);
  await link(page, "Open Inbox").click();
  await button(page, "Open message").first().click();
  await expect(page.getByText(/Thanks for applying to Spotify/)).toBeVisible();
  await page.getByRole("textbox", { name: "Reply draft" }).fill("Thanks for the invitation.");
  await button(page, "Save draft").click();
  await expect(page.getByText(/Saved in this demo/)).toBeVisible();
  await link(page, "View interviews").first().click();
  await button(page, /Confirm:.*Spotify/).click();
  await button(page, /Show the brief:.*Spotify/).click();
  await expect(page.getByText(/You paired 18 user interviews/)).toBeVisible();
  await button(page, /Summarize it/).click();
  await expect(page.getByText(/For your Spotify interview/)).toBeVisible();
  await link(page, "Applications").click();
  await link(page, /Spotify.*UX Researcher/).click();
  await button(page, "Show the answers").click();
  await expect(page.getByText(answer)).toBeVisible();
  await expect(button(page, "Edit")).toHaveCount(0);
  await button(page, "Reset").click();
  await expect(page.getByRole("heading", { name: "Your activity" })).toBeVisible();
  await link(page, "Jobs").click();
  await expect(page.locator(".job-list-item").filter({ hasText: "Spotify" })).toContainText(
    "Prepare an application",
  );
  expect(unexpected).toEqual([]);
});

test("mobile visitors can check again, page, filter, use Career DNA, change themes and leave", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  await page.goto("/");
  await link(page, "Try the demo").tap();
  await expect(page.getByRole("heading", { name: "Your activity" })).toBeVisible();
  await expect(button(page, "Check now")).toBeVisible({ timeout: 10000 });
  await link(page, "Jobs").tap();
  await link(page, "Next page").first().tap();
  await expect(page.locator(".job-list-item")).toHaveCount(2);
  await button(page, "Check now").tap();
  await expect(page.getByText("Checking for jobs")).toBeVisible();
  await expect(button(page, "Pause animation")).toHaveCount(0);
  await page.getByLabel("Sort by").selectOption("company");
  await expect(page.locator(".job-list-item").first()).toContainText("Airbnb");
  await button(page, "Filters").tap();
  await page.locator("select[name=source]").selectOption("alerts");
  await button(page, /Apply filters/).tap();
  await expect(page.locator(".job-list-item")).toHaveCount(2);
  await button(page, "Dark mode").tap();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await link(page, "Activity").tap();
  await link(page, "Career DNA").tap();
  await page.getByText("Leadership", { exact: true }).tap();
  await expect(page.locator("#dna-lead")).toHaveAttribute("open", "");
  await link(page, "Growth plan").tap();
  await page.getByRole("checkbox").first().check();
  await expect(page.getByText("1 of 3 steps complete")).toBeVisible();
  await link(page, "Join the waitlist").tap();
  await expect(page.getByRole("dialog", { name: "Get early access" })).toBeVisible();
  await page.close();
});

test("pausing cancels a pending send and declining never generates a reply", async ({ page }) => {
  await page.clock.install();
  await page.goto("/demo/?view=approvals");
  await button(page, "Approve").click();
  await link(page.locator("header"), /Scanning|All working/).click();
  await button(page, "Pause sending").click();
  await page.clock.fastForward(11000);
  await link(page, /^Review/).click();
  await expect(button(page, "Approve")).toBeDisabled();
  await button(page, "Resume demo sending").click();
  await expect(button(page, "Approve")).toBeEnabled();
  await button(page, "Not this one").click();
  await expect(page.getByText("You passed on this application")).toBeVisible();
  await link(page, /^Inbox/).click();
  await expect(page.getByText("Airbnb")).toHaveCount(0);
  await expect(button(page, "Open message")).toHaveCount(1);
  await link(page, "Jobs").click();
  await expect(page.locator(".job-list-item").filter({ hasText: "Airbnb" })).toContainText(
    "Prepare an application",
  );
});

test("automatic approval follows the profile setting and only uses pre-approved details", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/demo/?view=settings");
  await link(page, "Send applications for me").click();
  await button(page, "Stop sending these by themselves").click();
  await link(page, "GitHub job").click();
  await button(page, /Prepare an application/).click();
  await page.clock.fastForward(5000);
  await link(page, "Review application").click();
  await button(page, "Not this one").click();
  await link(page, "Account").click();
  await link(page, "Send applications for me").click();
  await button(page, "Send these by themselves").click();
  await link(page, "GitHub job").click();
  await button(page, /Prepare an application/).click();
  await page.clock.fastForward(5000);
  await expect(page.getByText(/Automatic approval using only/)).toBeVisible();
  await button(page, "Open the resume").click();
  await expect(page.getByRole("region", { name: "Sample resume" })).toContainText("Original");
  await page.clock.fastForward(10500);
  await link(page, "Open Inbox").click();
  await expect(page.getByText(/approved by your rule/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("GitHub")).toHaveCount(0);
});
