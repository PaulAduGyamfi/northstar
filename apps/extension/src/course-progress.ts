// Only public course identifiers. No query parameters, fragments or lesson IDs.
const paths = [
  ["coursera", "Coursera", /^www\.coursera\.org\/learn\/([^/]+)/],
  ["edx", "edX", /^learning\.edx\.org\/course\/([^/]+)/],
  [
    "linkedin_learning",
    "LinkedIn Learning",
    /^www\.linkedin\.com\/learning\/(?!paths\/|search\/|topics\/)([^/]+)/,
  ],
  [
    "datacamp",
    "DataCamp",
    /^(?:campus\.datacamp\.com\/courses|app\.datacamp\.com\/learn\/courses)\/([^/]+)/,
  ],
  [
    "pluralsight",
    "Pluralsight",
    /^(?:app|www)\.pluralsight\.com\/(?:library\/courses|courses)\/([^/]+)/,
  ],
  [
    "trailhead",
    "Trailhead",
    /^trailhead\.salesforce\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?content\/learn\/(?:modules|projects)\/([^/]+)/,
  ],
] as const;
export function courseTarget(raw?: string) {
  if (!raw || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  for (const [provider, name, path] of paths) {
    const slug = path.exec(u.hostname + u.pathname)?.[1];
    if (!slug || !/^[a-z0-9][a-z0-9:_+.-]{0,149}$/i.test(slug)) continue;
    return { provider, name, courseId: slug.replaceAll("+", "_"), page: u.origin + u.pathname };
  }
  return null;
}
type Target = NonNullable<ReturnType<typeof courseTarget>>;
// Chrome serializes the function into the active tab's isolated main frame.
// Only explicit completion states in the outline count. Never infer completion
// of the whole course from a partial or paginated list.
export function readModules(target: Target) {
  if (document.visibilityState !== "visible" || location.origin + location.pathname !== target.page)
    return null;
  const clean = (text?: string | null) => {
    const value = text?.replace(/\s+/g, " ").trim();
    return value &&
      value.length <= 180 &&
      !/[@]|:\/\/|www\.|\b\d{7,}\b|[\p{Cc}\p{Cf}]/iu.test(value)
      ? value
      : "";
  };
  const visible = (el: Element) =>
    !el.closest('footer,[hidden],[aria-hidden="true"],[inert]') &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  function displayed(root?: HTMLElement) {
    if (!root) return "";
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let result = "";
    for (let i = 0; i < 100; i++) {
      const node = walker.nextNode();
      if (!node) return clean(result);
      if (node.parentElement && visible(node.parentElement)) result += node.textContent ?? "";
      if (result.length > 512) return "";
    }
    return "";
  }
  const title =
    displayed(
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-course-title], [data-testid="course-title"], main h1',
        ),
      ).find(visible),
    ) || target.courseId.replaceAll("-", " ");
  const names = new Set<string>();
  const outline =
    '[data-module], [data-lesson], [data-unit], [data-testid="module"], [data-testid="lesson"], [data-testid="module-item"], [data-testid="lesson-item"], .classroom-toc-item, .unit-item, .course-item, .chapter-item';
  const done =
    '[data-completed="true"],[data-is-completed="true"],[data-status="completed" i],[aria-label="completed" i],[aria-label="watched" i],[data-testid="completed-icon"],[data-testid="check-circle-filled"]';
  const heading =
    '[data-module-title],[data-lesson-title],[data-testid*="title" i],h2,h3,h4,.title,a';
  const markers = document.querySelectorAll(done);
  if (markers.length > 500) return null;
  for (const marker of Array.from(markers)) {
    if (!visible(marker)) continue;
    const container = marker.closest(
      '[data-course-outline], [data-testid="course-outline"], [aria-label="Course content" i],.course-outline,.classroom-toc,.course-syllabus',
    );
    const row = marker.closest(outline) ?? (container ? marker.closest("li") : null);
    if (
      !row ||
      row.querySelector(outline + ",li") ||
      row.matches('[data-completed="false"],[data-status="incomplete"]')
    )
      continue;
    const el = Array.from(row.querySelectorAll<HTMLElement>(heading)).find(visible);
    const text = displayed(el);
    if (text) names.add(text);
    if (names.size > 50) return null;
  }
  if (!names.size) return null;
  return {
    provider: target.provider,
    courseId: target.courseId,
    title,
    completedModules: Array.from(names),
    completed: Array.from(
      document.querySelectorAll('[data-course-completed="true"],[data-testid="course-completed"]'),
    ).some(visible),
  };
}
