import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterEach, expect, it, vi } from "vitest";
import type { DriverRoute } from "./driver.js";
import { greenhouseUploads } from "./greenhouse-uploads.js";

const signing =
  "https://boards.greenhouse.io/uncacheable_attributes/presigned_fields?fields%5B%5D=resume&fields%5B%5D=cover_letter";
const store = "https://grnhse-prod-jben-us-east-1.s3.amazonaws.com/";
const upload = {
  field: "resume",
  fileName: "Résumé 1.pdf",
  bytes: Buffer.from([0, 254, 10, 13, 0, 255]),
};
const fields = [
  "utf8",
  "x-amz-server-side-encryption",
  "success_action_status",
  "policy",
  "x-amz-credential",
  "x-amz-algorithm",
  "x-amz-date",
  "x-amz-signature",
  "key",
  "authenticity_token",
  "Content-Type",
];
const main = {};
const scalar = (name: string) =>
  `--abc\r\nContent-Disposition: form-data; name="${name}"\r\n\r\ntest\r\n`;
const part = (name: string) =>
  `--abc\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`;
const body = (name = upload.fileName, bytes = upload.bytes, extra = "", key = "test") =>
  Buffer.concat([
    Buffer.from(
      fields
        .map((name) => (name === "key" ? scalar(name).replace("test", key) : scalar(name)))
        .join("") +
        extra +
        part(name),
    ),
    bytes,
    Buffer.from("\r\n--abc--\r\n"),
  ]);
type Request = ReturnType<DriverRoute["request"]>;
const request = (changes: Partial<Request> = {}): Request => ({
  method: () => "POST",
  url: () => store,
  isNavigationRequest: () => false,
  frame: () => main,
  headers: () => ({ "content-type": "multipart/form-data; boundary=abc" }),
  postDataBuffer: () => body(),
  response: async () => ({ status: () => 204 }),
  ...changes,
});
const get = (changes: Partial<Request> = {}) =>
  request({ method: () => "GET", url: () => signing, ...changes });

afterEach(() => {
  vi.useRealTimers();
});

it("requires the main frame signing response and closes a timed-out upload", async () => {
  vi.useFakeTimers();
  const guard = greenhouseUploads();
  const ready = guard.ready();
  guard.observe(get(), {});
  guard.observe(get({ isNavigationRequest: () => true }), main);
  guard.observe(get({ url: () => `${signing}&other=1` }), main);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await ready).toBe(false);
  const second = greenhouseUploads();
  second.observe(get({ response: async () => ({ status: () => 403 }) }), main);
  expect(await second.ready()).toBe(false);
  const third = greenhouseUploads();
  third.begin(upload);
  const completed = third.completed();
  await vi.advanceTimersByTimeAsync(10000);
  expect(await completed).toBe(false);
  expect(third.allow(request(), main)).toBe(false);
});

it("allows only one exact current attachment to the expected bucket from the main frame", async () => {
  const guard = greenhouseUploads();
  expect(guard.allow(request(), main)).toBe(false);
  expect(await guard.completed()).toBe(false);
  guard.begin(upload);
  expect(() => guard.begin(upload)).toThrow("pending");
  expect(guard.allow(request(), {})).toBe(false);
  for (const invalid of [
    request({ url: () => `${store}?redirect` }),
    request({ url: () => store.replace("https:", "http:") }),
    request({ method: () => "PUT" }),
    request({ isNavigationRequest: () => true }),
    request({ response: undefined }),
    request({ headers: () => ({ "content-type": "multipart/form-data; boundary=xyz" }) }),
    request({ postDataBuffer: () => null }),
    request({ postDataBuffer: () => body("other.pdf") }),
    request({ postDataBuffer: () => body(upload.fileName, Buffer.alloc(upload.bytes.length)) }),
    request({ postDataBuffer: () => body(undefined, undefined, scalar("key")) }),
    request({ postDataBuffer: () => body(undefined, undefined, `${part("other.pdf")}extra\r\n`) }),
    request({ postDataBuffer: () => Buffer.concat([body(), body()]) }),
    request({ postDataBuffer: () => body().subarray(0, -1) }),
  ])
    expect(guard.allow(invalid, main)).toBe(false);
  expect(guard.allow(request(), main)).toBe(true);
  expect(guard.allow(request(), main)).toBe(false);
  expect(await guard.completed()).toBe(true);
  const json = (url: string, name: string) =>
    request({
      postDataBuffer: () =>
        Buffer.from(
          JSON.stringify({
            job_application: { resume_url: url, resume_url_filename: name },
          }),
        ),
    });
  expect(guard.referencedBy(request())).toBe(false);
  expect(guard.referencedBy(json(`${store}other`, upload.fileName))).toBe(false);
  expect(guard.referencedBy(json(`${store}test`, "other.pdf"))).toBe(false);
  expect(guard.referencedBy(json(`${store}test`, upload.fileName))).toBe(true);
  guard.begin({ ...upload, field: "cover_letter", fileName: "letter.pdf" });
  expect(guard.allow(request(), main)).toBe(false);
  expect(guard.allow(request({ postDataBuffer: () => body("letter.pdf") }), main)).toBe(false);
  expect(
    guard.allow(
      request({ postDataBuffer: () => body("letter.pdf", upload.bytes, "", "another") }),
      main,
    ),
  ).toBe(true);
  expect(await guard.completed()).toBe(true);
});

it.each([302, 403, 500, null])("does not retry a failed upload (%s)", async (status) => {
  const guard = greenhouseUploads();
  guard.begin(upload);
  expect(
    guard.allow(
      request({ response: async () => (status ? { status: () => status } : null) }),
      main,
    ),
  ).toBe(true);
  expect(await guard.completed()).toBe(false);
  expect(guard.allow(request(), main)).toBe(false);
});

const browserPath = [
  process.env.NORTHSTAR_E2E_CHROMIUM,
  "/opt/pw-browsers/chromium",
  chromium.executablePath(),
].find((p): p is string => !!p && existsSync(p));
it.runIf(browserPath || process.env.CI === "true")(
  "checks Chromium's XHR FormData with an in-memory binary attachment offline",
  async () => {
    if (!browserPath) throw Error("no Chromium");
    const browser = await chromium.launch({
      executablePath: browserPath,
      proxy: { server: "http://127.0.0.1:1" },
    });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      const guard = greenhouseUploads();
      let allowed = 0;
      await context.route("**/*", async (route) => {
        const req = route.request();
        const headers = { "access-control-allow-origin": "*" };
        if (req.url() === "https://example.invalid/")
          return route.fulfill({
            contentType: "text/html",
            body: `<input type="file"><script>
          const input = document.querySelector('input');
          input.onchange = () => {
            const body = new FormData();
            for (const key of ${JSON.stringify(fields)}) body.append(key, "test");
            body.append("file", input.files[0]);
            const xhr = new XMLHttpRequest();
            xhr.upload.onprogress = () => {};
            xhr.open("POST", "${store}");
            xhr.send(body);
          };
          fetch("${signing}");
        </script>`,
          });
        if (req.url() === signing) {
          guard.observe(req, page.mainFrame());
          return route.fulfill({ headers, json: {} });
        }
        if (!guard.allow(req, page.mainFrame())) return route.abort();
        allowed++;
        return route.fulfill({ headers, status: 204 });
      });
      await page.goto("https://example.invalid/");
      expect(await guard.ready()).toBe(true);
      guard.begin(upload);
      await page.locator("input").setInputFiles({
        name: upload.fileName,
        mimeType: "application/pdf",
        buffer: upload.bytes,
      });
      expect(await guard.completed()).toBe(true);
      expect(allowed).toBe(1);
    } finally {
      await browser.close();
    }
  },
  25000,
);
