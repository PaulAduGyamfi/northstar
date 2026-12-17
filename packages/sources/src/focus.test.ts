import { describe, expect, it } from "vitest";
import { htmlToText } from "./extraction.js";
import { MIN_TEXT_AFTER_HEADING, pageNames, postingFocus } from "./focus.js";

// Synthetic pages only (invented company, .example hosts).
const BODY = "Globex builds payment APIs. ".repeat(30);
const listThenPosting = (title = "Backend Engineer III, Payments") => `<html><head>
<title>${title} — Globex Careers</title>
<meta property="og:title" content="${title}">
</head><body>
<h1>Jobs search results</h1><p>2,801 jobs matched</p>
<ul><li>Data Engineer</li><li>${title}</li><li>Store Manager</li></ul>
<h2>${title}</h2><p>${BODY}</p><h3>Minimum qualifications:</h3><p>Five years of Go.</p>
</body></html>`;

describe("postingFocus", () => {
  it("reads a page that lists other jobs first from its own job's heading on", () => {
    const html = listThenPosting();
    expect(postingFocus(html, htmlToText(html))).toBe(
      `Backend Engineer III, Payments — Globex Careers\n\nBackend Engineer III, Payments\n${BODY.trim()}\nMinimum qualifications:\nFive years of Go.`,
    );
  });

  it("never takes the job's own row in the list of other jobs for its heading", () => {
    const html = listThenPosting();
    expect(postingFocus(html, htmlToText(html))).not.toContain("Store Manager");
  });

  it("leaves the text whole when no heading has the posting after it", () => {
    const html = `<title>Backend Engineer III, Payments — Globex</title><p>${"Intro. ".repeat(100)}</p><h2>Backend Engineer III, Payments</h2><p>Apply now.</p>`;
    const text = htmlToText(html);
    expect(text.length).toBeGreaterThan(MIN_TEXT_AFTER_HEADING);
    expect(postingFocus(html, text)).toBe(text);
  });

  it("leaves the text whole when the page has no title of its own", () => {
    const html = `<ul><li>Data Engineer</li></ul><h2>Backend Engineer</h2><p>${BODY}</p>`;
    const text = htmlToText(html);
    expect(postingFocus(html, text)).toBe(text);
  });

  it("never takes a short title such as Careers for the job's heading", () => {
    expect(pageNames("<title>Careers</title>").names).toEqual([]);
  });

  it("reads the title without its site part as one of the page's names", () => {
    expect(pageNames("<title>Backend Engineer | Globex</title>").names).toEqual([
      "Backend Engineer | Globex",
      "Backend Engineer",
    ]);
  });

  it("reads a hostile page of unclosed meta tags in well under a second", () => {
    const html = `${"<meta property=og:title ".repeat(10_000)}>`;
    const start = performance.now();
    expect(pageNames(html).names).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("never reads a title or og:title past the page's head", () => {
    const html = `${" ".repeat(300 * 1024)}<title>Backend Engineer — Globex</title>`;
    expect(pageNames(html).names).toEqual([]);
  });

  it("reads an og:title written in single quotes", () => {
    expect(pageNames(`<meta property='og:title' content='Backend Engineer'>`).names).toEqual([
      "Backend Engineer",
    ]);
  });

  it("reads a title that sits deep in a large head, as Google's careers pages put it", () => {
    const styles = `<style>${".x{color:red}".repeat(80_000)}</style>`;
    const html = `<html><head>${styles}<title>Backend Engineer — Globex</title></head><body></body></html>`;
    expect(pageNames(html).names).toEqual(["Backend Engineer — Globex", "Backend Engineer"]);
  });

  it("never reads a title that sits in the page's body", () => {
    const html = `<html><head></head><body><title>Backend Engineer — Globex</title></body></html>`;
    expect(pageNames(html).names).toEqual([]);
  });

  it("cuts a title exactly when a letter before it lowercases to two characters", () => {
    const html = `<html><head><meta name="x" content="İİİİ"><title>Backend Engineer — Globex</title></head></html>`;
    expect(pageNames(html).title).toBe("Backend Engineer — Globex");
  });
});
