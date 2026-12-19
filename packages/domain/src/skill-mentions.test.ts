import { expect, it } from "vitest";
import { detectSkills, skillMentions, skillName } from "./skill-mentions.js";

it("links aliases to the first literal spelling in the source without splitting compound names", () => {
  expect(skillMentions("Built NodeJS APIs on Postgres, PostgreSQL and K8s.")).toEqual([
    { name: "Node.js", literal: "NodeJS" },
    { name: "PostgreSQL", literal: "Postgres" },
    { name: "Kubernetes", literal: "K8s" },
  ]);
  expect(
    detectSkills(
      "JavaScript, TypeScript, C#, C++, .NET, React Native, GitHub Actions, system design, technical writing",
    ),
  ).toEqual([
    "JavaScript",
    "TypeScript",
    "C#",
    "C++",
    ".NET",
    "React Native",
    "GitHub Actions",
    "system design",
    "technical writing",
  ]);
  expect(skillName("  PYTHON ")).toBe("Python");
});
it("ignores links, contact details, uncertain claims, negations and fragments", () => {
  expect(
    detectSkills(
      "https://example.org/Java www.example.com/SQL git@python.example\nWe go live and react to setbacks. No experience with Rust or Redis. I want to learn Go. PostgreSQLish, NoSQL.",
    ),
  ).toEqual([]);
  expect(
    detectSkills("Used Go and Java. Without PHP.\nImplemented APIs using GraphQL and REST."),
  ).toEqual(["Go", "Java", "GraphQL"]);
});

it("recognizes specific tools and business skills without treating domains as evidence", () => {
  expect(
    detectSkills(
      "Python.org React.dev Built ASP.NET Core tools for financial analysis using Power BI.",
    ),
  ).toEqual(["ASP.NET Core", "financial analysis", "Power BI"]);
});
