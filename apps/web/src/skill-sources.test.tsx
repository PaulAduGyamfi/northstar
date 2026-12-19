import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SkillSources, SkillSourcesBody } from "../app/career-dna/skill-sources";

it("keeps sources visible, long lists compact and new users able to start", () => {
  const data = SkillSourcesBody.parse({
    skills: [
      { name: "TypeScript", sources: ["resume", "github", "sample"] },
      ...["PostgreSQL", "Docker", "Rust", "SQL", "Node.js", "Terraform"].map((name) => ({
        name,
        sources: ["site"],
      })),
    ],
  });
  const html = renderToStaticMarkup(<SkillSources {...data} />);
  expect(html).toContain("Resume · GitHub · Work sample");
  expect(html).toContain("Show 1 more skill");
  expect(html.indexOf("Terraform")).toBeGreaterThan(html.indexOf("<details"));
  expect(renderToStaticMarkup(<SkillSources skills={[]} />)).toContain(
    "Add a resume or work sample",
  );
});
