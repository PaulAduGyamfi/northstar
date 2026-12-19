import { expect, it } from "vitest";
import { linkedInExport } from "./linkedin.js";

it.each(["Certifications", "Courses", "Projects", "Publications"])(
  "reads %s locally and ignores private columns",
  (file) => {
    const r = linkedInExport(
      file + ".csv",
      '\uFEFFName,Authority,Url,Description\r\n"SQL, ""advanced""",Example,https://example.com/?key=hidden,"two\nlines"\r\n=HYPERLINK(),Example,,\n',
    );
    expect(r.items[0]).toMatchObject({
      title: 'SQL, "advanced"',
      skills: ["SQL"],
      issuer: "Example",
    });
    expect(r.skipped).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/hidden|lines|HYPERLINK/);
  },
);
it("rejects malformed CSV, excess rows and unrelated data", () => {
  for (const data of [
    'Name\n"unclosed',
    "Name,Name\nA,B",
    "Email\nx",
    "Name\n" + "A\n".repeat(1001),
  ])
    expect(() => linkedInExport("Projects.csv", data)).toThrow();
  expect(() => linkedInExport("Connections.csv", "Name\nA")).toThrow();
});

it("keeps distinct titles separate and repeated imports stable", () => {
  const result = linkedInExport("Courses.csv", "Name\nFirst\nSecond\nFirst").items.map(
    (x) => x.externalId,
  );
  expect(result[0]).not.toEqual(result[1]);
  expect(result[0]).toEqual(result[2]);
});
