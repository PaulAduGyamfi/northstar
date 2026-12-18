import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FillPosition, fillByLabel, type LabelFillResult } from "./by-hand.js";
import { deadProxy } from "./test/dead-proxy.js";

// The label fill (NS-512) in a real Chromium, run from its own source text as Chrome runs it
// (`executeScript` serialises the function), on offline synthetic forms shaped like Workday,
// Oracle, iCIMS, SmartRecruiters, Workable and a custom form. The pages are set from strings
// (`setContent`), the browser's proxy is a closed loopback port: nothing reaches the network.
// Every person, company and answer is invented.

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ proxy: { server: await deadProxy() } });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

// Every page counts presses on its buttons and links, so a test can show none was pressed.
const PRESS_LOG = `<script>
  window.presses = [];
  document.addEventListener("click", (e) => {
    const hit = e.target.closest("button, a, [type=submit]");
    if (hit) window.presses.push(hit.textContent.trim() || hit.getAttribute("aria-label"));
  }, true);
  document.addEventListener("submit", (e) => { e.preventDefault(); window.presses.push("submit"); }, true);
</script>`;

type Entry = { label: string; value: string };

async function run(
  html: string,
  entries: Entry[],
  positions: FillPosition[] = [],
): Promise<{ page: Page; result: LabelFillResult; presses: string[] }> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body>${PRESS_LOG}${html}</body></html>`);
  // As Chrome does: the function's own text, called with JSON arguments.
  const result = (await page.evaluate(
    `(${fillByLabel.toString()})(${JSON.stringify(entries)}, null, null, null, ${JSON.stringify(positions)})`,
  )) as LabelFillResult;
  const presses = (await page.evaluate("window.presses")) as string[];
  return { page, result, presses };
}

const value = (page: Page, sel: string) => page.locator(sel).inputValue();
const checked = (page: Page, sel: string) => page.locator(sel).isChecked();

describe("a Workday-shaped form", () => {
  const WORKDAY = `
    <form>
      <label for="email">Email Address</label><input id="email" type="text">
      <label for="terms">I have read and agree to the terms *</label>
      <input id="terms" type="checkbox" required>
      <span id="src">How Did You Hear About Us?</span>
      <button type="button" aria-haspopup="listbox" aria-labelledby="src">Select One</button>
      <div data-section="1">
        <label for="c1">Company</label><input id="c1" type="text" value="Example Corp">
        <fieldset><legend>From</legend>
          <label for="m1">Month</label><input id="m1" type="text">
          <label for="y1">Year</label><input id="y1" type="text">
        </fieldset>
        <fieldset><legend>To</legend>
          <label for="m1e">Month</label><input id="m1e" type="text">
          <label for="y1e">Year</label><input id="y1e" type="text">
        </fieldset>
      </div>
      <div data-section="2">
        <label for="c2">Company</label><input id="c2" type="text" value="Sample Labs">
        <fieldset><legend>From</legend>
          <label for="m2">Month</label><input id="m2" type="text">
          <label for="y2">Year</label><input id="y2" type="text">
        </fieldset>
        <fieldset><legend>To</legend>
          <label for="m2e">Month</label><input id="m2e" type="text">
          <label for="y2e">Year</label><input id="y2e" type="text">
        </fieldset>
      </div>
      <button type="submit">Submit</button>
    </form>`;
  const JOBS: FillPosition[] = [
    { employer: "Example Corp", start: "2021-03", end: null },
    { employer: "Sample Labs", start: "2018-01", end: "2021-02" },
  ];

  it("fills each job's dates only in the row whose company box names it, and leaves a current job's end empty", async () => {
    const { page } = await run(WORKDAY, [], JOBS);
    const read = async (ids: string[]) => Promise.all(ids.map((id) => value(page, `#${id}`)));
    expect(await read(["m1", "y1", "m1e", "y1e", "m2", "y2", "m2e", "y2e"])).toEqual([
      "03",
      "2021",
      "",
      "",
      "01",
      "2018",
      "02",
      "2021",
    ]);
  });

  it("leaves the terms box and a button dropdown for Paul's click, and presses nothing", async () => {
    const { page, result, presses } = await run(WORKDAY, [
      { label: "Email address", value: "jo@example.com" },
      { label: "How did you hear about us?", value: "Job board" },
    ]);
    expect([result, await checked(page, "#terms"), presses]).toEqual([
      {
        filled: 1,
        skipped: 0,
        needsClick: ["I have read and agree to the terms *", "How Did You Hear About Us?"],
      },
      false,
      [],
    ]);
  });

  it("fills no dates for a company box no stored job matches", async () => {
    const { page } = await run(
      WORKDAY,
      [],
      [{ employer: "Other Co", start: "2020-01", end: null }],
    );
    expect([await value(page, "#m1"), await value(page, "#m2")]).toEqual(["", ""]);
  });
});

// An Oracle-shaped typeahead: the list comes a moment after typing (as from its server), the
// first row is highlighted, and picking a row sets the box.
const TYPEAHEAD = (id: string, label: string, rows: string[], linkRows = false) => `
  <label for="${id}">${label}</label>
  <input id="${id}" type="text" role="combobox" aria-autocomplete="list" aria-controls="${id}-list" aria-expanded="false">
  <ul id="${id}-list" role="listbox"></ul>
  <script>
    (() => {
      const box = document.getElementById("${id}");
      const list = document.getElementById("${id}-list");
      const rows = ${JSON.stringify(rows)};
      box.addEventListener("input", () => {
        setTimeout(() => {
          list.innerHTML = "";
          const typed = box.value.toLowerCase();
          rows.filter((r) => r.toLowerCase().includes(typed.slice(0, 3))).forEach((r, i) => {
            const li = document.createElement("li");
            li.setAttribute("role", "option");
            if (i === 0) li.setAttribute("aria-selected", "false"), li.className = "highlighted";
            if (${linkRows}) { const a = document.createElement("a"); a.href = "#"; a.textContent = r; li.append(a); }
            else li.textContent = r;
            li.addEventListener("mousedown", (e) => e.preventDefault());
            li.addEventListener("click", () => {
              box.value = r;
              li.setAttribute("aria-selected", "true");
              list.innerHTML = "";
            });
            list.append(li);
          });
          box.setAttribute("aria-expanded", "true");
        }, 150);
      });
    })();
  </script>`;

describe("an Oracle-shaped typeahead", () => {
  it("picks the one row equal to the answer, not the highlighted one above it", async () => {
    const html = TYPEAHEAD("country", "Country", [
      "United States Minor Outlying Islands",
      "United States",
      "United Kingdom",
    ]);
    const { page, result } = await run(html, [{ label: "Country", value: "United States" }]);
    expect([result, await value(page, "#country")]).toEqual([
      { filled: 1, skipped: 0 },
      "United States",
    ]);
  });

  it("never fills a box whose label reads as a verification code, whatever was sent", async () => {
    const html = `<label for="otp">Verification code</label><input id="otp" type="text">`;
    const { page, result } = await run(html, [{ label: "Verification code", value: "123456" }]);
    expect([result, await value(page, "#otp")]).toEqual([{ filled: 0, skipped: 0 }, ""]);
  });
});

describe("an iCIMS-shaped form", () => {
  const ICIMS = `
    <label for="state">State</label>
    <select id="state"><option value="">Select</option><option value="NY">New York</option><option value="NJ">New Jersey</option></select>
    <fieldset><legend>Which shifts can you work?</legend>
      <label><input type="checkbox" id="s1"> Weekdays</label>
      <label><input type="checkbox" id="s2"> Weekends</label>
      <label><input type="checkbox" id="s3"> Nights</label>
    </fieldset>
    <label for="vet">I identify as a protected veteran</label><input id="vet" type="checkbox">
    <label for="news">Send me job alerts</label><input id="news" type="checkbox">
    <div class="experience">
      <label for="emp">Employer</label><input id="emp" type="text" value="Example Corp">
      <label for="sd">Start Date</label><input id="sd" type="date">
      <label for="ed">End Date</label><input id="ed" type="date">
    </div>`;

  it("ticks only the group's box the answer names, and leaves an EEO box unanswered for Paul", async () => {
    const { page, result } = await run(ICIMS, [
      { label: "State", value: "New York" },
      { label: "Which shifts can you work?", value: "Weekends" },
    ]);
    const boxes = await Promise.all(
      ["#s1", "#s2", "#s3", "#vet", "#news"].map((s) => checked(page, s)),
    );
    expect([result, await value(page, "#state"), boxes]).toEqual([
      { filled: 2, skipped: 0, needsClick: ["I identify as a protected veteran"] },
      "NY",
      [false, true, false, false, false],
    ]);
  });

  it("fills a full date box only from a full stored date, never inventing a day", async () => {
    const full = await run(
      ICIMS,
      [],
      [{ employer: "Example Corp", start: "2021-03-15", end: null }],
    );
    const month = await run(ICIMS, [], [{ employer: "Example Corp", start: "2021-03", end: null }]);
    expect([
      await value(full.page, "#sd"),
      await value(full.page, "#ed"),
      await value(month.page, "#sd"),
      month.result,
    ]).toEqual([
      "2021-03-15",
      "",
      "",
      { filled: 0, skipped: 1, needsClick: ["I identify as a protected veteran"] },
    ]);
  });
});

describe("a SmartRecruiters-shaped typeahead", () => {
  it("clears what it typed and leaves the box for Paul when no row equals the answer", async () => {
    const html = TYPEAHEAD("city", "City", ["Bostonia", "Boston Heights"]);
    const { page, result } = await run(html, [{ label: "City", value: "Boston" }]);
    expect([result, await value(page, "#city")]).toEqual([
      { filled: 0, skipped: 0, needsClick: ["City"] },
      "",
    ]);
  });

  it("never presses a row that is a link", async () => {
    const html = TYPEAHEAD("school", "School", ["Example University"], true);
    const { page, result, presses } = await run(html, [
      { label: "School", value: "Example University" },
    ]);
    expect([result, await value(page, "#school"), presses]).toEqual([
      { filled: 0, skipped: 0, needsClick: ["School"] },
      "",
      [],
    ]);
  });
});

describe("a Workable-shaped form", () => {
  // A framework that keeps its own state from clicks, as React does for checkboxes.
  const WORKABLE = `
    <label for="reloc">Are you willing to relocate?</label><input id="reloc" type="checkbox">
    <label for="remote">Open to remote work</label><input id="remote" type="checkbox" checked>
    <div>
      <label for="co">Company name</label><input id="co" type="text" value="Sample Labs">
      <label for="from">Start date</label><input id="from" type="month">
      <label for="to">End date</label><input id="to" type="month">
    </div>
    <script>window.clicks = 0; document.getElementById("reloc").addEventListener("click", () => window.clicks++);</script>`;

  it("ticks a lone box with a yes by clicking it, and never unticks one on a no", async () => {
    const { page, result } = await run(WORKABLE, [
      { label: "Are you willing to relocate?", value: "Yes" },
      { label: "Open to remote work", value: "No" },
    ]);
    expect([
      result,
      await checked(page, "#reloc"),
      await checked(page, "#remote"),
      await page.evaluate("window.clicks"),
    ]).toEqual([{ filled: 1, skipped: 0 }, true, true, 1]);
  });

  it("fills month boxes in the row whose company box names the job", async () => {
    const { page } = await run(
      WORKABLE,
      [],
      [{ employer: "Sample Labs", start: "2018-01", end: "2021-02" }],
    );
    expect([await value(page, "#from"), await value(page, "#to")]).toEqual(["2018-01", "2021-02"]);
  });
});

describe("a custom form", () => {
  const CUSTOM = `
    <form>
      <div class="job">
        <label for="org">Organization</label><input id="org" type="text" value="Example Corp">
        <div role="group" aria-label="Start date">
          <label for="sm">Month</label>
          <select id="sm"><option value="">--</option><option>January</option><option>February</option><option>March</option></select>
          <label for="sy">Year</label>
          <select id="sy"><option value="">--</option><option>2020</option><option>2021</option></select>
        </div>
      </div>
      <label for="robot">I'm not a robot</label><input id="robot" type="checkbox">
      <label for="consent">I consent to the processing of my data</label><input id="consent" type="checkbox">
      <button type="submit">Submit application</button>
    </form>`;

  it("picks split month and year lists by name, never touches the robot check, and never submits", async () => {
    const { page, result, presses } = await run(
      CUSTOM,
      [{ label: "I'm not a robot", value: "Yes" }],
      [{ employer: "Example Corp", start: "2021-03", end: null }],
    );
    expect([
      result,
      await page.locator("#sm").evaluate((s) => (s as HTMLSelectElement).selectedOptions[0]?.text),
      await value(page, "#sy"),
      await checked(page, "#robot"),
      await checked(page, "#consent"),
      presses,
    ]).toEqual([
      { filled: 2, skipped: 0, needsClick: ["I consent to the processing of my data"] },
      "March",
      "2021",
      false,
      false,
      [],
    ]);
  });

  it("ticks a consent box only with an answer sent for it", async () => {
    const { page, result } = await run(CUSTOM, [
      { label: "I consent to the processing of my data", value: "I agree" },
    ]);
    expect([result, await checked(page, "#consent")]).toEqual([{ filled: 1, skipped: 0 }, true]);
  });
});

describe("what a page can't make the fill do (review findings)", () => {
  it("leaves a dropdown for Paul when the page ignores the pick, clearing what it typed", async () => {
    const html = `
      <label for="dept">Department</label>
      <input id="dept" type="text" role="combobox" aria-controls="dept-list">
      <ul id="dept-list" role="listbox"><li role="option">Engineering</li></ul>`;
    const { page, result } = await run(html, [{ label: "Department", value: "Engineering" }]);
    expect([result, await value(page, "#dept")]).toEqual([
      { filled: 0, skipped: 0, needsClick: ["Department"] },
      "",
    ]);
  });

  it("never presses an option that sits inside a link or a submit button", async () => {
    const html = `
      <form>
        <label for="a">Team</label>
        <input id="a" type="text" role="combobox" aria-controls="a-list">
        <a href="#elsewhere" id="a-list" role="listbox"><span role="option">Platform</span></a>
        <label for="b">Office</label>
        <input id="b" type="text" role="combobox" aria-controls="b-list">
        <button type="submit" id="b-list" role="listbox"><span role="option">Remote</span></button>
      </form>`;
    const { result, presses } = await run(html, [
      { label: "Team", value: "Platform" },
      { label: "Office", value: "Remote" },
    ]);
    expect([result, presses]).toEqual([
      { filled: 0, skipped: 0, needsClick: ["Team", "Office"] },
      [],
    ]);
  });

  it("fills no school's dates from a job, even with one employer box on the form", async () => {
    const html = `
      <form>
        <div><label for="e">Employer</label><input id="e" type="text" value="Example Corp"></div>
        <div>
          <label for="s">School</label><input id="s" type="text" value="Example University">
          <label for="sd">Start date</label><input id="sd" type="month">
        </div>
      </form>`;
    const { page, result } = await run(
      html,
      [],
      [{ employer: "Example Corp", start: "2021-03", end: null }],
    );
    expect([result, await value(page, "#sd")]).toEqual([{ filled: 0, skipped: 0 }, ""]);
  });

  it("fills no dates when the page holds more filled employer boxes than stored jobs", async () => {
    const row = (id: string, name: string) => `
      <div><label for="${id}">Company</label><input id="${id}" type="text" value="${name}">
      <label for="${id}d">Start date</label><input id="${id}d" type="month"></div>`;
    const html = row("g1", "Guess One") + row("g2", "Example Corp") + row("g3", "Guess Three");
    const { page } = await run(
      html,
      [],
      [{ employer: "Example Corp", start: "2021-03", end: null }],
    );
    expect(await value(page, "#g2d")).toBe("");
  });

  it("keeps lone boxes inside a fieldset that wraps a whole section lone", async () => {
    const html = `
      <fieldset><legend>Application</legend>
        <label for="p">I agree to the privacy policy</label><input id="p" type="checkbox">
        <label for="r">Willing to relocate</label><input id="r" type="checkbox">
      </fieldset>`;
    const { page, result } = await run(html, [{ label: "Willing to relocate", value: "Yes" }]);
    expect([result, await checked(page, "#r")]).toEqual([
      { filled: 1, skipped: 0, needsClick: ["I agree to the privacy policy"] },
      true,
    ]);
  });

  it("drops quotes and direction marks from a label it shows Paul", async () => {
    const html = `<label for="t">I agree" to ‮the terms</label><input id="t" type="checkbox" required>`;
    const { result } = await run(html, []);
    expect(result.needsClick).toEqual(["I agree to the terms"]);
  });

  it("still checks the one radio a legend's answer names", async () => {
    const html = `
      <fieldset><legend>Do you need sponsorship?</legend>
        <label><input type="radio" name="s" id="y"> Yes</label>
        <label><input type="radio" name="s" id="n"> No</label>
      </fieldset>`;
    const { page, result } = await run(html, [{ label: "Do you need sponsorship?", value: "No" }]);
    expect([result, await checked(page, "#y"), await checked(page, "#n")]).toEqual([
      { filled: 1, skipped: 0 },
      false,
      true,
    ]);
  });

  it("leaves a dropdown for Paul when the page ignores the pick and empties its list on blur", async () => {
    const html = `
      <label for="loc">Location</label>
      <input id="loc" type="text" role="combobox" aria-controls="loc-list">
      <ul id="loc-list" role="listbox"><li role="option">Remote</li></ul>
      <script>
        document.getElementById("loc").addEventListener("blur", () => {
          document.getElementById("loc-list").innerHTML = "";
        });
      </script>`;
    const { page, result } = await run(html, [{ label: "Location", value: "Remote" }]);
    expect([result, await value(page, "#loc")]).toEqual([
      { filled: 0, skipped: 0, needsClick: ["Location"] },
      "",
    ]);
  });

  it("leaves a box labelled only Sign for Paul", async () => {
    const html = `<label for="sg">Sign</label><input id="sg" type="checkbox">`;
    const { result } = await run(html, []);
    expect(result.needsClick).toEqual(["Sign"]);
  });
});
