import { PREVIEW_FOOTER } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { SAMPLE_RESUME, sampleExtract } from "../test/sample.js";
import {
  capPreviewText,
  PREVIEW_MAX_ATOMS,
  PREVIEW_MAX_BYTES,
  PreviewExtract,
  previewFromExtract,
} from "./preview.js";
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

  it("gives the bands the rubric gives for the atoms' quotes alone", () => {
    const x = sampleExtract();
    const result = previewFromExtract(x, SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    const report = buildCareerDna({
      atoms: x.atoms.map((a, i) => ({
        id: `${i}`,
        what: "",
        how: a.how,
        sourceQuote: a.sourceQuote,
      })),
      stories: [],
    });
    expect(result.view.dimensions.map((d) => d.band)).toEqual(report.dimensions.map((d) => d.band));
  });

  it("never counts a rubric term the model put in `what` that its quote doesn't have", () => {
    const honest = previewFromExtract(sampleExtract(), SAMPLE_RESUME);
    const x = sampleExtract();
    for (const a of x.atoms)
      a.what = "led architecture leadership mentoring communication infrastructure kubernetes";
    const padded = previewFromExtract(x, SAMPLE_RESUME);
    expect(padded).toEqual(honest);
  });

  it("counts a quote once however often the model repeats it", () => {
    const x = sampleExtract();
    const first = x.atoms[0];
    if (!first) throw new Error("no atom");
    x.atoms.push(...Array.from({ length: 20 }, () => ({ ...first })));
    const result = previewFromExtract(x, SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    expect([result.atomsUsed, result.atomsDropped]).toEqual([sampleExtract().atoms.length, 20]);
  });

  it("drops a quote of fewer than four words", () => {
    const x = sampleExtract();
    const first = x.atoms[0];
    if (!first) throw new Error("no atom");
    x.atoms.push({
      ...first,
      what: "x",
      how: [],
      impact: null,
      scope: null,
      sourceQuote: "EXPERIENCE",
    });
    const result = previewFromExtract(x, SAMPLE_RESUME);
    if (!result.ok) throw new Error(result.reason);
    expect(result.atomsDropped).toBe(1);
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

describe("the preview's own output (prompt v2, NS-540)", () => {
  const quotes = sampleExtract().atoms.map((a) => ({ sourceQuote: a.sourceQuote, how: a.how }));

  it("builds the same view from just the quotes and tools as from a full extraction", () => {
    expect(previewFromExtract({ atoms: quotes }, SAMPLE_RESUME)).toEqual(
      previewFromExtract(sampleExtract(), SAMPLE_RESUME),
    );
  });

  it("takes at most ten atoms from the model", () => {
    const eleven = Array.from({ length: PREVIEW_MAX_ATOMS + 1 }, (_, i) => ({
      sourceQuote: `Built thing number ${i} for the team.`,
      how: [],
    }));
    expect([
      PreviewExtract.safeParse({ atoms: eleven.slice(0, PREVIEW_MAX_ATOMS) }).success,
      PreviewExtract.safeParse({ atoms: eleven }).success,
    ]).toEqual([true, false]);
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
