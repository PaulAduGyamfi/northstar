import { PREVIEW_FOOTER } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { SAMPLE_RESUME, sampleExtract } from "../test/sample.js";
import { capPreviewText, PREVIEW_MAX_BYTES, previewFromExtract } from "./preview.js";
import { buildCareerDna } from "./report.js";

// The public Career DNA preview from an extraction held in memory (NS-540, ADR-0086). Synthetic
// resume only (test/sample.ts).

describe("the public Career DNA preview (NS-540)", () => {
  it("builds the allow-listed view with the preview's own footer from a faithful extraction", () => {
    const result = previewFromExtract(sampleExtract(), SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    expect([result.view.footer, result.atomsDropped, result.atomsUsed]).toEqual([
      PREVIEW_FOOTER,
      0,
      sampleExtract().atoms.length,
    ]);
  });

  it("gives the same bands the rubric gives for those atoms", () => {
    const x = sampleExtract();
    const result = previewFromExtract(x, SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    const report = buildCareerDna({
      atoms: x.atoms.map((a, i) => ({
        id: `${i}`,
        what: a.what,
        how: a.how,
        sourceQuote: a.sourceQuote,
      })),
      stories: [],
    });
    expect(result.view.dimensions.map((d) => d.band)).toEqual(report.dimensions.map((d) => d.band));
  });

  it("drops an atom whose quote isn't in the text before the rubric counts it", () => {
    const x = sampleExtract();
    const atom = x.atoms[0];
    if (atom) atom.sourceQuote = "Invented a quantum Kubernetes compiler used by 9 billion people.";
    const result = previewFromExtract(x, SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    expect([result.atomsDropped, result.atomsUsed]).toEqual([1, x.atoms.length - 1]);
  });

  it("refuses when no atom survives the provenance check", () => {
    const x = sampleExtract();
    for (const a of x.atoms) a.sourceQuote = "Not a line of this resume at all.";
    expect(previewFromExtract(x, SAMPLE_RESUME)).toEqual({ ok: false, reason: "no_evidence" });
  });

  it("puts nothing from the resume in the view: no employer, title or quote", () => {
    const result = previewFromExtract(sampleExtract(), SAMPLE_RESUME);
    const shown = JSON.stringify(result);
    const fromResume = [
      ...sampleExtract().roles.flatMap((r) => [r.employer, r.title]),
      ...sampleExtract().atoms.map((a) => a.sourceQuote),
    ];
    expect(fromResume.filter((t) => shown.includes(t))).toEqual([]);
  });
});

describe("the preview's text cap (ADR-0086 item 3)", () => {
  it("leaves a short text as it is", () => {
    expect(capPreviewText("Short resume.")).toBe("Short resume.");
  });

  it("cuts a long text to the byte cap without splitting a character", () => {
    const text = "語".repeat(5_000); // 3 bytes each
    const cut = capPreviewText(text);
    expect([
      new TextEncoder().encode(cut).length <= PREVIEW_MAX_BYTES,
      cut.includes("\uFFFD"),
      cut.length,
    ]).toEqual([true, false, Math.floor(PREVIEW_MAX_BYTES / 3)]);
  });
});
