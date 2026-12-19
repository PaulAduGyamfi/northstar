// The submission-proof verdict (NS-549, ADR-0088, accepted as written): the one place that says
// what proves an application went out. Two signals can: a confirmation the browser can see on a
// known path (`dom`), or a receipt email to the application's own tag, from a verified sender,
// after the latest press (`mail`, NS-427). A network success never can (APPLY-008, ADR-0059,
// NS-436): `network` is an input only so callers hand it over and this verdict provably ignores it.
// Plain code, no I/O.

// What the browser saw after the press: the site's own confirmation on its known path, or nothing
// that counts (no page, another host, the form still there, words shown before the press).
export type DomSignal = "confirmed" | "none";

// What the network said about the press, for traces only: a success, a failure, or not observed.
export const NETWORK_SIGNALS = ["ok", "failed", "unknown"] as const;
export type NetworkSignal = (typeof NETWORK_SIGNALS)[number];

export type ProofSignals = {
  dom: DomSignal;
  // A matched tagged receipt after the latest press, from the checks in packages/db
  // (`handoffMailProof`, `apply_handoff_done_mail_guard`), which stay the authority for it.
  mail: boolean;
  network: NetworkSignal;
};

// Which signal proved it, as recorded on the submission's events (`proof`).
export const PROOF_KINDS = ["dom", "mail"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];

export type ProofVerdict =
  | { verdict: "submitted"; by: ProofKind }
  | { verdict: "needs_human"; by: null };

// Sent only on a visible confirmation or a qualifying receipt; anything else after a press waits
// for Paul (`no_confirmation`, the press kept, never a retry). The visible confirmation is named
// first when both are there: it was seen at the press itself.
export function verdictFor(signals: ProofSignals): ProofVerdict {
  if (signals.dom === "confirmed") return { verdict: "submitted", by: "dom" };
  if (signals.mail) return { verdict: "submitted", by: "mail" };
  // `signals.network` is deliberately unread: a network success is never proof.
  return { verdict: "needs_human", by: null };
}
