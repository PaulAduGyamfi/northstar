// Local integration points for a future experiment. No identifiers or outbound analytics.
export function goal(name) {
  window.dispatchEvent(new CustomEvent("northstar:goal", { detail: { name, headline: "A" } }));
}
