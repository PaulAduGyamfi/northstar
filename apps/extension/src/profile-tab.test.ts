import { type Browser, chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { profileTabUrl, readProfileTab, type TabFacts, type TabRefusal } from "./profile-tab.js";
import { deadProxy } from "./test/dead-proxy.js";

// The profile tab read (NS-530 slice 7b) in a real Chromium, run from its own source text as
// Chrome runs it. Every page is a synthetic stand-in served by a route on the context, and the
// browser's proxy is a closed loopback port: nothing reaches the network. The person is invented.

const SOURCE = "https://www.linkedin.com/in/alex-example/";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ proxy: { server: await deadProxy() } });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const OWN = `<button aria-label="Add profile section">Add section</button>`;
// Every profile shows Experience; the reader stops without its anchor.
const EXPERIENCE = `<section><div id="experience"></div><h2>Experience</h2><div>Engineer</div></section>`;
const TOP = (headline: string, extra = OWN) =>
  `<section><h1>Alex Example</h1><div class="text-body-medium">${headline}</div>${extra}</section>${EXPERIENCE}`;
const ABOUT = (text: string) =>
  `<section><div id="about"></div><h2>About</h2><div>${text}</div><button>see more</button></section>`;
const FEATURED = `<section><div id="featured"></div><h2>Featured</h2><a href="https://example.com/">A post</a></section>`;

// Opens the stand-in page at `at`, then reads it for `source`; also counts requests the read made.
async function read(
  body: string,
  source = SOURCE,
  at = SOURCE,
): Promise<{ result: TabFacts | TabRefusal; requests: number }> {
  const context = await browser.newContext();
  await context.route("**/*", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html>${body}` }),
  );
  const page = await context.newPage();
  await page.goto(at);
  let requests = 0;
  context.on("request", () => {
    requests += 1;
  });
  const result = (await page.evaluate(
    `(${readProfileTab.toString()})(${JSON.stringify(source)})`,
  )) as TabFacts | TabRefusal;
  await context.close();
  return { result, requests };
}

describe("readProfileTab", () => {
  it("answers three yes facts on Paul's own full profile, and no page words", async () => {
    const { result, requests } = await read(
      `<main>${TOP("Backend engineer")}${ABOUT("I build payment systems.")}${FEATURED}</main>`,
    );
    expect(result).toEqual({ headline: true, about: true, featured: true });
    expect(JSON.stringify(result)).not.toMatch(/payment|Backend|Alex/);
    expect(requests).toBe(0);
  });

  it("answers no for an empty headline, an About with only its heading and no Featured", async () => {
    const { result } = await read(`<main>${TOP("")}${ABOUT("")}</main>`);
    expect(result).toEqual({ headline: false, about: false, featured: false });
  });

  it("finds the owner's button by its words when it has no label", async () => {
    const { result } = await read(
      `<main>${TOP("Backend engineer", "<button>Add profile section</button>")}</main>`,
    );
    expect(result).toEqual({ headline: true, about: false, featured: false });
  });

  it("counts a hidden Featured section as missing", async () => {
    const hidden = FEATURED.replace("<section>", '<section style="display:none">');
    const { result } = await read(`<main>${TOP("Backend engineer")}${hidden}</main>`);
    expect(result).toEqual({ headline: true, about: false, featured: false });
  });

  it("refuses someone else's profile, which has no add-section button", async () => {
    const { result } = await read(`<main>${TOP("Backend engineer", "")}${FEATURED}</main>`);
    expect(result).toBe("not_own");
  });

  it("refuses when the add-section button is hidden", async () => {
    const hiddenOwn = `<button aria-label="Add profile section" style="display:none">Add</button>`;
    const { result } = await read(`<main>${TOP("Backend engineer", hiddenOwn)}</main>`);
    expect(result).toBe("not_own");
  });

  it("refuses someone else's profile whose Featured link is named like the owner's button", async () => {
    const spoof = `<section><div id="featured"></div><h2>Featured</h2><a href="https://example.com/" aria-label="Add profile section">Add profile section</a><button>Add profile section</button></section>`;
    const { result } = await read(`<main>${TOP("Backend engineer", "")}${spoof}</main>`);
    expect(result).toBe("not_own");
  });

  it("stops when the headline line is gone from the top card, a changed layout", async () => {
    const top = TOP("Backend engineer").replace('class="text-body-medium"', 'class="renamed"');
    const { result } = await read(`<main>${top}${ABOUT("I build payment systems.")}</main>`);
    expect(result).toBe("stop");
  });

  it("stops when the Experience anchor is gone, so a missing section isn't a guess", async () => {
    const top = TOP("Backend engineer").replace(EXPERIENCE, "");
    const { result } = await read(`<main>${top}${ABOUT("I build payment systems.")}</main>`);
    expect(result).toBe("stop");
  });

  it("stops on a sign-in wall", async () => {
    const { result } = await read(
      `<main>${TOP("Backend engineer")}</main><form><input type="password"></form>`,
    );
    expect(result).toBe("stop");
  });

  it("stops when the tab moved to another page after the click", async () => {
    const { result } = await read(
      `<main>${TOP("Backend engineer")}</main>`,
      SOURCE,
      "https://www.linkedin.com/in/someone-else/",
    );
    expect(result).toBe("stop");
  });

  it("stops on a page with no profile name", async () => {
    const { result } = await read(`<main>${OWN}</main>`);
    expect(result).toBe("stop");
  });
});

describe("profileTabUrl", () => {
  it("takes only a profile's own https page on www.linkedin.com", () => {
    expect(
      [
        SOURCE,
        "https://www.linkedin.com/in/alex-example",
        "https://www.linkedin.com/in/alex-example/details/skills/",
        "https://www.linkedin.com/in/alex-example/?trk=x",
        "http://www.linkedin.com/in/alex-example/",
        "https://linkedin.com/in/alex-example/",
        "https://www.linkedin.com.example.com/in/alex-example/",
        "https://www.linkedin.com/jobs/view/42/",
        undefined,
      ].map((url) => profileTabUrl(url) !== null),
    ).toEqual([true, true, false, true, false, false, false, false, false]);
  });
});
