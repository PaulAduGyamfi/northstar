import { describe, expect, it } from "vitest";
import { NETWORK_SIGNALS, type ProofSignals, verdictFor } from "./submission-proof.js";

// The submission-proof verdict (NS-549, ADR-0088) over every combination of its signals.

const DOMS = ["confirmed", "none"] as const;
const MAILS = [true, false] as const;

const every: ProofSignals[] = DOMS.flatMap((dom) =>
  MAILS.flatMap((mail) => NETWORK_SIGNALS.map((network) => ({ dom, mail, network }))),
);

describe("verdictFor", () => {
  it("sends on a visible confirmation, named as the DOM's", () => {
    expect(verdictFor({ dom: "confirmed", mail: false, network: "unknown" })).toEqual({
      verdict: "submitted",
      by: "dom",
    });
  });

  it("sends on a qualifying receipt email, named as the mail's", () => {
    expect(verdictFor({ dom: "none", mail: true, network: "unknown" })).toEqual({
      verdict: "submitted",
      by: "mail",
    });
  });

  it("names the visible confirmation when both are there", () => {
    expect(verdictFor({ dom: "confirmed", mail: true, network: "ok" })).toEqual({
      verdict: "submitted",
      by: "dom",
    });
  });

  it("never sends on a network success alone", () => {
    expect(verdictFor({ dom: "none", mail: false, network: "ok" })).toEqual({
      verdict: "needs_human",
      by: null,
    });
  });

  it("gives the same verdict whatever the network said, in every combination", () => {
    const changed = every.filter(
      (s) =>
        JSON.stringify(verdictFor(s)) !== JSON.stringify(verdictFor({ ...s, network: "unknown" })),
    );
    expect([every.length, changed]).toEqual([12, []]);
  });

  it("sends exactly when the DOM confirmed or the mail matched", () => {
    expect(every.map((s) => [s.dom, s.mail, s.network, verdictFor(s).verdict])).toEqual(
      every.map((s) => [
        s.dom,
        s.mail,
        s.network,
        s.dom === "confirmed" || s.mail ? "submitted" : "needs_human",
      ]),
    );
  });
});
