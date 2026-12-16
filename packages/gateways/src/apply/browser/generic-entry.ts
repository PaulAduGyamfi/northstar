import { genericHost } from "@northstar/domain";

type EntryElement = {
  tagName: string;
  innerText?: string;
  form?: (EntryElement & { elements: ArrayLike<EntryElement> }) | null;
  getAttribute(name: string): string | null;
  closest(selector: string): unknown;
  checkVisibility(options: { opacityProperty: true; visibilityProperty: true }): boolean;
};

type EntryDocument = {
  baseURI: string;
  querySelectorAll(selector: string): ArrayLike<EntryElement>;
};

declare const document: EntryDocument;

// Runs in the untrusted page. Read links and declarative destinations only, never dispatch
// a click, execute an inline handler, or submit a form to find the next page. Search bars
// are common on job descriptions. Any other answer control stops this search.
export function collectApplyEntries(_arg: null, doc?: EntryDocument): string[] | null {
  const d = doc ?? document;
  if (!d.querySelectorAll) return null;
  const inputs = d.querySelectorAll("input, textarea, select, [contenteditable=true]");
  if (inputs.length > 100) return null;
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    if (
      input?.tagName !== "INPUT" ||
      !["hidden", "reset", "button", "submit", "search"].includes(
        (input.getAttribute("type") ?? "").toLowerCase(),
      )
    )
      return null;
  }
  const controls = d.querySelectorAll("a[href], button, [role=button], [role=link]");
  if (controls.length > 300) return null;
  const targets: string[] = [];
  const add = (raw: string | null): boolean => {
    if (!raw || raw.length > 2000 || targets.length >= 16) return false;
    try {
      targets.push(new URL(raw, d.baseURI).href);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < controls.length; i++) {
    const item = controls[i];
    if (
      !item ||
      item.closest(
        "[hidden], [inert], [disabled], [aria-disabled=true], [aria-hidden=true], [download]",
      )
    )
      continue;
    // biome-ignore lint/performance/useDomNodeTextContent: link selection uses only rendered labels.
    const label = (item.innerText?.trim() || item.getAttribute("aria-label") || "").replace(
      /\s+/g,
      " ",
    );
    if (
      !/^(?:apply(?: now| online| manually| (?:for|to) (?:this |the )?(?:job|role|position))?|(?:start|begin|continue)(?: your| my)? application)$/i.test(
        label,
      )
    )
      continue;
    if (!item.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    if (item.form || item.closest("form, [form], [formaction], [type=submit]")) {
      // A standalone GET button with no fields sometimes replaces a normal
      // link. Read its action as a URL. Never run the form or its listeners.
      const form = item.form;
      if (
        !form ||
        item.tagName !== "BUTTON" ||
        item.closest("[form], [formaction], [formmethod], [formenctype], [formtarget], [name]") ||
        form.elements.length !== 1 ||
        form.elements[0] !== item ||
        (form.getAttribute("method") ?? "get").toLowerCase() !== "get" ||
        (item.getAttribute("type") ?? "submit").toLowerCase() !== "submit" ||
        !add(form.getAttribute("action"))
      )
        return null;
      continue;
    }
    if (
      !add(
        item.getAttribute("href") ??
          item.getAttribute("data-apply-url") ??
          item.getAttribute("data-href") ??
          item.getAttribute("data-url"),
      )
    )
      return null;
  }
  // Some job descriptions embed the same posting's application as a separate
  // document. Only consider a declared application, never an arbitrary frame
  // or srcdoc. The host, posting path and query are checked again in Node.
  const frames = d.querySelectorAll("iframe[src]");
  if (frames.length > 16) return null;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (
      !frame ||
      frame.closest("[hidden], [inert], [aria-hidden=true], [srcdoc], [sandbox]") ||
      !frame.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    const title = frame.getAttribute("title") ?? frame.getAttribute("aria-label");
    if (
      title &&
      /^(?:job )?application(?: form)?$/i.test(title.trim()) &&
      !add(frame.getAttribute("src"))
    )
      return null;
  }
  return targets;
}

// Fragments never appear on the wire. Ignore only a single trailing slash when
// comparing the actual tab URL, and preserve any query that identifies this job.
export function sameApplyEntry(expected: string, url: string, request = false): boolean {
  if (!genericHost(expected) || genericHost(url) !== genericHost(expected)) return false;
  const normalized = (link: string) => {
    const u = new URL(link);
    if (request) u.hash = "";
    u.pathname = u.pathname.replace(/\/$/, "");
    return u.href;
  };
  return normalized(expected) === normalized(url);
}

// Recheck page output in Node. Keep the entire posting path and query, allowing only
// named application steps appended to them. Never pick among competing destinations.
export function nextApplyEntry(current: string, entries: unknown): string | "wait" | null {
  if (!genericHost(current) || !Array.isArray(entries) || entries.length > 16) return null;
  if (
    entries.length === 0 ||
    (entries.every((entry) => entry === current) && new URL(current).hash)
  )
    return "wait";
  const [target] = entries;
  if (
    typeof target !== "string" ||
    target.length > 2000 ||
    entries.some((other) => other !== target) ||
    genericHost(target) !== genericHost(current)
  )
    return null;
  const from = new URL(current);
  const next = new URL(target);
  const path = from.pathname.replace(/\/$/, "");
  const to = next.pathname.replace(/\/$/, "");
  if (!path || /%(?:2f|5c|25|00)/i.test(path) || next.href === from.href) return null;
  if (from.hash && !/^#(?:apply|application|application-form)$/i.test(from.hash)) return null;
  if (next.hash && !/^#(?:apply|application|application-form)$/i.test(next.hash)) return null;
  if (path === to) {
    if (next.search === from.search && next.hash) return next.href;
    if (!from.search && /^\?apply=(?:1|true|now|manual)$/i.test(next.search)) return next.href;
    return null;
  }
  if (next.search !== from.search) return null;
  // Some routers put the verb before the job id. Keep the entire tenant and
  // jobs path and the literal id. Never infer an id from a position title.
  const job = /^(.*\/(?:jobs?|positions?|openings?|requisitions?))\/([a-zA-Z0-9_-]{1,120})$/.exec(
    path,
  );
  if (job && to === `${job[1]}/apply/${job[2]}`) return next.href;
  if (!to.startsWith(`${path}/`)) return null;
  const step = to.slice(path.length + 1);
  if (/^(?:apply|application|apply-now|application-form)$/i.test(step)) return next.href;
  if (
    /\/(?:apply|application|apply-now)$/i.test(path) &&
    /^(?:start|manual|applyManually)$/i.test(step)
  )
    return next.href;
  return null;
}
