import { expect, it } from "vitest";
import { employerJobUrl } from "./employer-url.js";

const job = "https://jobs.example.com/en_US/careers/JobDetail?jobId=42&source=SN_LinkedIn";
const safety = "https://www.linkedin.com/safety/go/?url=";
const wrap = (target: string) => safety + encodeURIComponent(target).replaceAll(".", "%2E");
const wrapped = `${wrap(job)}&urlhash=example&mt=example&isSdui=true`;
const credentials = new URL(job);
credentials.username = "user";
const invalid = [
  "job/42",
  "http://jobs.example.com/42",
  "javascript:alert(1)",
  "https://jobs.example.com:3000/42",
  credentials.href,
  "https://jobs.example.com/42%xx",
  "https://jobs.example.com/\n42",
  "https://localhost/42",
  "https://test.local/42",
  "https://test.internal/42",
  "https://intranet/42",
  "https://127.0.0.1/42",
  "https://0x7f000001/42",
  "https://[::1]/42",
  "https://[::ffff:127.0.0.1]/42",
  "https://jobs.linkedin.com/jobs/view/42",
  "https://www.linkedin.com./jobs/view/42",
  "https://lnkd.in/example",
  "https://jobs.example.com/redirect?url=https%3A%2F%2Flinkedin.com%2Fjobs",
  wrapped.replace("www.linkedin.com", "linkedin.com.example.com"),
  wrapped.replace("safety/go", "jobs/view"),
  wrapped.replace("www.", "other."),
  wrapped.replace("https:", "http:"),
  wrapped.replace("https%3A", "https%253A"),
  `${wrapped}&amp;url=https://jobs.example.com/43`,
  `${wrapped}&URL=https://jobs.example.com/43`,
  safety,
  `${safety}%zz`,
  `https://jobs.example.com/${"a".repeat(2048)}`,
];

it("reads one LinkedIn safety link and keeps the employer’s complete job query", () => {
  expect(employerJobUrl(wrapped)).toBe(job);
  expect(employerJobUrl(wrapped.replaceAll("&", "&amp;"))).toBe(job);
  expect(employerJobUrl(wrapped.replace("www.", ""))).toBe(job);
});

it("accepts the direct destination on the leaving page without tracking identifiers", () => {
  expect(employerJobUrl(job)).toBe(job);
  expect(employerJobUrl(`${job}&utm_source=test&trk=example&trackingId=example`)).toBe(job);
});

it("refuses ambiguous, nested and unsafe links even inside a valid wrapper", () => {
  expect(employerJobUrl(wrap(wrapped))).toBeNull();
  for (const link of invalid) {
    expect(employerJobUrl(link), link).toBeNull();
    expect(employerJobUrl(wrap(link)), link).toBeNull();
  }
});

it("agrees with the standalone Chrome extension on the same links", async () => {
  const file = new URL("../../../apps/extension/src/employer-url.ts", import.meta.url);
  const extension = (await import(/* @vite-ignore */ file.href)) as {
    employerJobUrl: typeof employerJobUrl;
  };
  const routes = ["/#/job/123", "/#!/jobs/456", "/#footer"].map(
    (path) => `https://jobs.example.com${path}`,
  );
  expect(routes.map((url) => employerJobUrl(wrap(url)))).toEqual([
    routes[0],
    routes[1],
    "https://jobs.example.com/",
  ]);
  const urls = [
    ...routes,
    ...routes.map(wrap),
    job,
    wrapped,
    wrapped.replaceAll("&", "&amp;"),
    ...invalid,
    ...invalid.map(wrap),
  ];
  expect(urls.map(extension.employerJobUrl)).toEqual(urls.map(employerJobUrl));
});
