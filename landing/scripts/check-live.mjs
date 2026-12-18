// Read-only smoke check. Never submit the form, follow a redirect or contact a subscriber.
import assert from "node:assert/strict";

const site = "https://meetnorthstar.app";
async function get(url) {
  return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
}
async function check(label, verify) {
  try {
    await verify();
    console.log("PASS", label);
  } catch (error) {
    console.error("FAIL", label, error.cause?.code || error.message);
    process.exitCode = 1;
  }
}

await check("Homepage, signup target and canonical", async () => {
  const response = await get(`${site}/`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(`rel="canonical" href="${site}/"`), "Check the canonical URL");
  assert.ok(html.includes('action="/api/waitlist"'), "Check the signup form");
  assert.ok(
    html.includes(`property="og:image" content="${site}/assets/northstar-social.jpg"`),
    "Check the social image",
  );
});
for (const [path, value] of [
  ["/robots.txt", `Sitemap: ${site}/sitemap.xml`],
  ["/sitemap.xml", `<loc>${site}/</loc>`],
]) {
  await check(path, async () => {
    const response = await get(site + path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(value), "Unexpected contents");
  });
}
await check("Social preview image", async () => {
  const response = await get(`${site}/assets/northstar-social.jpg`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /^image\/jpeg/);
  await response.body.cancel();
});
for (const path of ["/", "/assets/northstar.svg?source=launch&check=1"]) {
  await check(`www${path}`, async () => {
    const response = await get(`https://www.meetnorthstar.app${path}`);
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("Location"), site + path);
  });
}
