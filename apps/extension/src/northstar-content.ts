// Isolated, top-level Northstar page only. A real click arms one short-lived
// scan. A scheduled Gmail pass or a page event alone cannot start a lookup.
(() => {
  if (
    window !== window.top ||
    !/^http:\/\/(?:northstar\.localhost|localhost|127\.0\.0\.1):3100$/.test(location.origin)
  )
    return;

  const allowed = () => location.pathname === "/" || location.pathname === "/jobs";
  // MV3 workers have no DOM. Parse inside the isolated content script only.
  // Never insert these nodes into the page or expose the HTML via page events.
  function parse(message: unknown) {
    const { html, id } = message as { html: string; id: string };
    const template = document.implementation.createHTMLDocument("").createElement("template");
    template.innerHTML = html;
    const root = template.content;
    if (
      root.querySelector(
        'input[type="password"], iframe[src*="captcha" i], form[action*="/checkpoint/"], .authwall, meta[http-equiv="refresh" i], #captcha-internal, form[action*="/login" i]',
      )
    )
      return null;
    const canonical =
      Array.from(root.querySelectorAll<HTMLLinkElement>("link[rel]"))
        .find((link) => link.rel.toLowerCase() === "canonical")
        ?.getAttribute("href") ??
      root.querySelector('meta[property="og:url"]')?.getAttribute("content") ??
      undefined;
    const anchors = root.querySelectorAll(
      'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
    );
    const links: string[] = [];
    if (anchors.length <= 10) {
      for (const anchor of Array.from(anchors)) {
        if (
          anchor.closest(
            '[hidden], [inert], [aria-hidden="true" i], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i]',
          )
        )
          continue;
        const posting = anchor.closest("[data-job-id]")?.getAttribute("data-job-id");
        if (posting && posting !== id) continue;
        const href = anchor.getAttribute("href");
        if (!href || href.length > 8192) return { canonical, links: [] };
        links.push(href.startsWith("/safety/go/") ? `https://www.linkedin.com${href}` : href);
      }
    }
    return { canonical, links };
  }
  let port: chrome.runtime.Port | undefined;
  let clicked: number | undefined;
  document.addEventListener(
    "click",
    (event) => {
      if (
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest("button[data-northstar-stop-links]")
      ) {
        port?.disconnect();
        port = undefined;
        clicked = undefined;
        return;
      }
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
  function start(event: Event) {
    if (clicked === undefined || performance.now() - clicked > 10_000 || !allowed()) return;
    clicked = undefined;
    const scanId: unknown = (event as CustomEvent).detail;
    if (typeof scanId !== "string" || scanId.length !== 36) return;
    if (port) return;
    const connection = chrome.runtime.connect({ name: scanId });
    port = connection;
    connection.onMessage.addListener((message) => connection.postMessage(parse(message)));
    connection.onDisconnect.addListener(() => {
      if (port === connection) port = undefined;
    });
  }
  document.addEventListener("ns:resolve-linkedin-background", start);
  // Older Northstar pages can use the new worker while the app updates.
  document.addEventListener("ns:resolve-linkedin", start);
})();
