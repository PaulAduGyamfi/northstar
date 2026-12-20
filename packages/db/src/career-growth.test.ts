import { CandidateId } from "@northstar/domain";
import { proposal } from "@northstar/evidence";
import { expect, it } from "vitest";
import { readCareerGrowth } from "./growth-evidence.js";
import { changeLearning, learningHistory } from "./learning-history.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

it("projects only the selected skills of a current course into the rubric", async () => {
  const { db, close } = await createTestDb();
  try {
    const owner = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    const item = proposal.parse({
      sourceKind: "college",
      externalId: "school",
      title: "AWS",
      skills: ["AWS", "SQL"],
    });
    await changeLearning(db, owner, {
      action: "propose",
      items: [{ item, mode: "self_reported" }],
    });
    expect(await readCareerGrowth(db, owner)).toEqual([]);
    const [row] = await learningHistory(db, owner);
    if (!row) throw Error();
    await changeLearning(db, owner, { action: "review", id: row.id, skills: ["SQL"] });
    expect(await readCareerGrowth(db, owner)).toEqual([
      {
        id: expect.any(String),
        kind: "skill",
        what: "SQL",
        how: ["SQL"],
        quote: "SQL",
        evidenceTier: "coursework",
      },
    ]);
  } finally {
    await close();
  }
});
