export const DETAILS_GRACE_MS = 2_500;

export type JobDetails = {
  description: string;
  title?: string;
  company?: string;
  location?: string;
};

type Posting = { hrefs: string[]; details?: JobDetails };

// Chrome serializes this function for a manual save. Check now uses the same
// reader on an inert fragment without layout, scripts or a LinkedIn tab.
// Keep this function self-contained. Never read the surrounding page text.
export function readCompanyAction(
  source: string | DocumentFragment,
  postingId: string,
): Posting | "missing" | "stop" {
  const live = typeof source === "string";
  const visible = (el: Element) =>
    live
      ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : !el.closest(
          '[hidden], [inert], [aria-hidden="true" i], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i]',
        );
  if (live) {
    if (location.href !== source || location.origin !== "https://www.linkedin.com") return "stop";
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    const expired = nav?.responseStatus === 404 || nav?.responseStatus === 410;
    if (!expired && nav && nav.responseStatus >= 400) return "stop";
    const blocked = document.querySelectorAll(
      'input[type="password"], iframe[src*="captcha" i], form[action*="/checkpoint/"], .authwall',
    );
    if (Array.from(blocked).some(visible)) return "stop";
    if (expired) return "missing";
  }

  const root = live ? document : source;
  const unrelated = [
    'form, input, textarea, select, [contenteditable], [role="dialog"], [aria-busy="true"]',
    'aside, nav, script, style, iframe, [hidden], [aria-hidden="true"], .visually-hidden',
    ".jobs-search-results-list, .job-card-container, .jobs-similar-jobs, .similar-jobs",
    '[class*="recommendation" i], [aria-label*="recommended" i], [aria-label*="similar jobs" i]',
  ].join(", ");
  const exclude = `${unrelated}, footer, button, [role="button"]`;
  const eligible = (el: Element) => visible(el) && !el.closest(exclude);
  const belongs = (el: Element) => {
    for (const attr of ["data-job-id", "data-job-posting-id"]) {
      const id = el.closest(`[${attr}]`)?.getAttribute(attr);
      if (id && id !== postingId) return false;
    }
    return true;
  };
  const links = root.querySelectorAll<HTMLAnchorElement>(
    'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
  );
  if (links.length > 10) return "missing";
  const hrefs: string[] = [];
  for (const link of Array.from(links)) {
    if (!visible(link) || link.closest(unrelated)) continue;
    if (!belongs(link)) {
      if (live) return "missing";
      continue;
    }
    // A relative link in the inert template must never resolve against Northstar.
    const href = live ? link.href : link.getAttribute("href");
    if (!href || href.length > 8192) return "missing";
    hrefs.push(href.startsWith("/safety/go/") ? `https://www.linkedin.com${href}` : href);
  }
  if (!hrefs.length) return { hrefs };

  const candidates = (selector: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(eligible);

  // Search can replace the URL before replacing the old job pane.
  for (const title of candidates('h1 a[href*="/jobs/view/"]')) {
    const id = /\/jobs\/view\/(?:[^/?#]+-)?(\d+)(?:[/?#]|$)/.exec(
      title.getAttribute("href") ?? "",
    )?.[1];
    if (id && id !== postingId) return "missing";
  }

  // Read only visible text nodes under the chosen field. Nested controls,
  // hidden copies, forms and recommendation cards do not contribute text.
  const text = (root: Element, limit: number) => {
    let value = "";
    const visit = (el: Element) => {
      const block = /^(BR|P|DIV|LI|H[1-6])$/.test(el.tagName);
      if (block) value += "\n";
      if (el.tagName === "LI") value += "- ";
      for (const child of Array.from(el.childNodes)) {
        if (value.length >= limit * 2) break;
        if (child.nodeType === Node.TEXT_NODE)
          value += (child.textContent ?? "").slice(0, limit * 2);
        else if (
          child instanceof HTMLElement &&
          !child.matches(exclude) &&
          visible(child) &&
          belongs(child)
        )
          visit(child);
      }
      if (block) value += "\n";
    };
    visit(root);
    return value
      .replace(/[^\S\n]+/g, " ")
      .replace(/ *\n[\n ]*/g, "\n")
      .trim();
  };

  // Prefer the selected member pane or public posting. For LinkedIn's
  // generated class names, accept a single "About the job" heading followed
  // by its own text block. Never fall back to the surrounding main/section.
  const about = /^about the job$/i;
  let fields = candidates(
    [
      "#job-details, .jobs-description-content__text, .jobs-description__content",
      ".jobs-box__html-content, .jobs-description__text, .description__text .show-more-less-html__markup",
      '[data-test-id="job-description"], [data-testid="job-description"]',
    ].join(", "),
  );
  fields = fields.filter((el) => !fields.some((other) => other !== el && el.contains(other)));
  if (!fields.length) {
    const headings = candidates('h2, h3, h4, [role="heading"]').filter((el) =>
      about.test(text(el, 40)),
    );
    if (headings.length > 1) return { hrefs };
    const heading = headings[0];
    if (heading) {
      if (!belongs(heading)) return "missing";
      const parent = heading.parentElement;
      const block =
        heading.nextElementSibling ??
        (parent?.matches("header, div, span") ? parent.nextElementSibling : null);
      if (
        block instanceof HTMLElement &&
        block.matches("p, div, span, ul, ol") &&
        eligible(block) &&
        !block.querySelector('section, article, h1, h2, [role="heading"]')
      )
        fields = [block];
    } else {
      fields = candidates(".show-more-less-html__markup").filter(
        (el) =>
          !el.closest('.about-company, .company-description, [aria-label*="about the company" i]'),
      );
    }
  }
  const field = fields[0];
  if (!field || fields.length !== 1) return { hrefs };
  if (!belongs(field)) return "missing";
  const description = text(field, 16_000)
    .replace(/^-\s*\n/gm, "- ")
    .replace(/^about the job(?:\n|$)/i, "")
    .trim()
    .slice(0, 16_000)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  if (!description || /^loading[. …]*$/i.test(description)) return { hrefs };

  const metadata = (selectors: string[], limit: number) => {
    for (const selector of selectors) {
      const values = candidates(selector)
        .filter(belongs)
        .map((el) => text(el, limit).replace(/\s+/g, " "))
        .filter(Boolean);
      if (values.length)
        return new Set(values).size === 1 && values[0] && values[0].length <= limit
          ? values[0]
          : undefined;
    }
  };
  const title = metadata(
    [
      ".job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .top-card-layout__title, .topcard__title",
      'h1 a[href*="/jobs/view/"], [data-test-id="job-top-card-title"]',
      "main h1",
    ],
    300,
  );
  const company = metadata(
    [
      ".job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link",
      '.topcard a[href*="/company/"], .jobs-unified-top-card a[href*="/company/"]',
    ],
    200,
  );
  const place = metadata(
    [
      ".jobs-unified-top-card__bullet, .topcard__flavor--bullet, .job-details-jobs-unified-top-card__tertiary-description-container > span:first-child",
      ".job-details-jobs-unified-top-card__primary-description-container > .tvm__text:first-child",
    ],
    300,
  )
    ?.split("·")[0]
    ?.trim();
  const details: JobDetails = { description };
  if (title) details.title = title;
  if (company) details.company = company;
  if (place) details.location = place;
  return { hrefs, details };
}
