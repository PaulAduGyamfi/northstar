import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { GET as robots } from "../src/pages/robots.txt.js";
import { GET as sitemap } from "../src/pages/sitemap.xml.js";

test("the sitemap lists exactly the canonical public pages and previews discourage crawling", async () => {
  const site = new URL("https://northstar.example");
  const xml = await sitemap({ site }).text();
  const urls = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), (match) => match[1]);
  assert.deepEqual(
    urls,
    ["/", "/product/", "/privacy/", "/terms/"].map((route) => new URL(route, site).href),
  );
  assert.ok((await robots({ site }).text()).includes(new URL("/sitemap.xml", site).href));
  assert.doesNotMatch(await sitemap({}).text(), /<loc>/);
  assert.match(await robots({}).text(), /Disallow: \//);
});

test("the Single Redirect matches only www and keeps the full path and query", () => {
  const rule = JSON.parse(readFileSync("cloudflare/www-redirect.json", "utf8"));
  assert.equal(rule.expression, '(http.host eq "www.meetnorthstar.app")');
  assert.equal(rule.action, "redirect");
  assert.equal(rule.enabled, true);
  const redirect = rule.action_parameters.from_value;
  assert.equal(redirect.status_code, 301);
  assert.equal(
    redirect.target_url.expression,
    'concat("https://meetnorthstar.app", http.request.uri.path)',
  );
  assert.equal(redirect.preserve_query_string, true);
});
