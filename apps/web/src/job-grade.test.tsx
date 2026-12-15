import { renderToStaticMarkup as render } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JobGrade } from "./job-grade";

describe("job fit visuals", () => {
  it.each([
    [0, 39, "rose", "skip", "Weak match"],
    [40, 59, "peach", "skip", "Lower match"],
    [60, 69, "honey", "suggest", "Worth considering"],
    [70, 79, "lime", "suggest", "Promising match"],
    [80, 89, "mint", "queue", "Strong match"],
    [90, 100, "emerald", "queue", "Exceptional match"],
  ] as const)(
    "uses the same color from %i through %i on both views",
    (first, last, tone, band, title) => {
      for (const score of [first, last]) {
        for (const expanded of [false, true]) {
          const html = render(<JobGrade score={score} band={band} expanded={expanded} />);
          expect(html).toContain(`data-tone="${tone}"`);
          expect(html).toContain(`data-view="${expanded ? "gauge" : "ring"}"`);
          expect(html).toContain(`aria-label="Fit ${score} out of 100 · ${title}"`);
          if (expanded) expect(html).toContain(`>${title}</span>`);
        }
      }
    },
  );
  it("draws an empty track for zero and a complete circle at 100", () => {
    expect(render(<JobGrade score={0} />)).not.toContain("grade-fill");
    expect(render(<JobGrade score={100} />)).toContain('stroke-dasharray="100 100"');
    expect(render(<JobGrade score={100} expanded />)).toContain('transform="rotate(180)"');
  });
  it("server-renders the final score without depending on motion or hydration", () => {
    for (const expanded of [false, true]) {
      const html = render(<JobGrade score={86} expanded={expanded} />);
      expect(html).toContain(">86</text>");
      expect(html).not.toContain("data-motion=");
      expect(html).toContain('aria-label="Fit 86 out of 100"');
    }
  });
  it("keeps each animated gradient and progress mask local to one job", () => {
    const html = render(
      <>
        <JobGrade score={90} />
        <JobGrade expanded score={90} />
        <JobGrade expanded score={90} />
      </>,
    );
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(html).toContain(`url(#${id})`);
  });
  it("announces qualifiers alongside the same description as the gauge", () => {
    const words = "Fit 74 on what Northstar could check, 1 unknown · Worth a look · a stretch";
    const html = render(<JobGrade expanded score={74} band="suggest" words={words} />);
    expect(html).toContain(
      'aria-label="Fit 74 on what Northstar could check, 1 unknown · Promising match · a stretch"',
    );
  });
  it("keeps unavailable scores separate from zero", () => {
    for (const score of [undefined, null, -1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      const html = render(<JobGrade expanded score={score} />);
      expect(html).toContain("Not scored yet");
      expect(html).not.toContain("<svg");
    }
  });
  it("uses the supplied assessment when a score alone would be misleading", () => {
    const html = render(<JobGrade expanded score={94} band="skip" />);
    expect(html).toContain("Weak match");
    expect(html).not.toContain("Exceptional match");
  });
  it("keeps score and label accessible at orbit size", () => {
    const html = render(<JobGrade compact score={86} band="queue" />);
    expect(html).toContain("orbit-grade");
    expect(html).toContain("Fit 86 out of 100");
    expect(html).toContain("Strong match");
  });
});
