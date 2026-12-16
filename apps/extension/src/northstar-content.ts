// Isolated, top-level Northstar page only. A real click arms one short-lived
// scan. A scheduled Gmail pass or a page event alone cannot start tab access.
(() => {
  if (
    window !== window.top ||
    !/^http:\/\/(?:northstar\.localhost|localhost|127\.0\.0\.1):3100$/.test(location.origin)
  )
    return;

  const allowed = () => location.pathname === "/" || location.pathname === "/jobs";
  let clicked: number | undefined;
  document.addEventListener(
    "click",
    (event) => {
      if (
        event.isTrusted &&
        allowed() &&
        event.target instanceof Element &&
        event.target.closest("button[data-northstar-check-now]")
      ) {
        clicked = performance.now();
      }
    },
    true,
  );
  document.addEventListener("ns:resolve-linkedin", (event) => {
    if (clicked === undefined || performance.now() - clicked > 10_000 || !allowed()) return;
    clicked = undefined;
    const scanId: unknown = (event as CustomEvent).detail;
    if (typeof scanId !== "string" || scanId.length !== 36) return;
    void chrome.runtime.sendMessage({ type: "linkedin_check", scanId }).catch(() => {});
  });
})();
