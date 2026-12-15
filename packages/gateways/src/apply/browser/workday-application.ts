import { type GenericField, GenericFormPage, isDisguisedLabel } from "@northstar/domain";

export const WORKDAY_FLOW = '[data-automation-id="applyFlowPage"]';
export const WORKDAY_NEXT = `${WORKDAY_FLOW} button[data-automation-id="bottom-navigation-next-button"]`;

type Element = {
  querySelectorAll(selector: string): ArrayLike<Element>;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  getClientRects(): ArrayLike<unknown>;
  innerText: string;
  id: string;
  type: string;
  required: boolean;
  labels: ArrayLike<Element>;
  options?: ArrayLike<{ text: string }>;
  closest(selector: string): Element | null;
  checked: boolean;
  name: string;
  selectedIndex: number;
  value: string;
  maxLength: number;
  files?: ArrayLike<{ name: string }>;
  action: string;
};
declare const document: Element & { location: { origin: string } };

// Runs inside the tab. Workday places its navigation outside the form.
// Only read controls with unique ids in the active application.
export function workdayStep(_: null) {
  const roots = document.querySelectorAll('[data-automation-id="applyFlowPage"]');
  const root = roots[0];
  if (
    !root ||
    roots.length !== 1 ||
    document.querySelectorAll(
      '[role="dialog"],iframe,input[type=password],[data-automation-id="signInContent"]',
    ).length
  )
    return null;
  const find = (selector: string) => Array.from(root.querySelectorAll(selector));
  const next = find('button[data-automation-id="bottom-navigation-next-button"]');
  const button = next[0];
  if (
    !button ||
    next.length !== 1 ||
    !button.getClientRects().length ||
    button.matches(":disabled,[aria-disabled=true]")
  )
    return null;
  if (
    find(
      "[form],[formaction],[formtarget],[formmethod],[contenteditable],[role=combobox],[role=listbox],[aria-haspopup=listbox],[role=radio],[role=checkbox],[aria-invalid=true],[role=alert]",
    ).length
  )
    return null;
  if (
    find("form").some(
      (f) => f.matches("[target]") || new URL(f.action).origin !== document.location.origin,
    )
  )
    return null;
  const fields: GenericField[] = [];
  const groups = new Set<Element>();
  for (const el of find("input:not([type=hidden]),textarea,select")) {
    if (
      !/^[\w:.-]{1,150}$/.test(el.id) ||
      document.querySelectorAll(`[id="${el.id}"]`).length !== 1 ||
      el.matches(":disabled,[readonly],[aria-hidden=true]") ||
      !el.getClientRects().length
    )
      return null;
    if (el.type === "radio") {
      const group = el.closest("fieldset");
      if (
        !group ||
        !/^[\w:.-]{1,150}$/.test(group.id) ||
        document.querySelectorAll(`[id="${group.id}"]`).length !== 1 ||
        !/^[\w:.-]{1,150}$/.test(el.name)
      )
        return null;
      if (groups.has(group)) continue;
      groups.add(group);
      const legend = group.querySelectorAll("legend");
      const radios = Array.from(group.querySelectorAll("input[type=radio]"));
      if (
        legend.length !== 1 ||
        !legend[0]?.getClientRects().length ||
        radios.length < 2 ||
        radios.length !==
          document.querySelectorAll(`input[type=radio][name="${el.name}"]`).length ||
        radios.some(
          (r) =>
            r.name !== el.name || r.labels.length !== 1 || !r.labels[0]?.getClientRects().length,
        )
      )
        return null;
      // biome-ignore lint/performance/useDomNodeTextContent: visible question only.
      const label = legend[0].innerText.trim();
      // biome-ignore lint/performance/useDomNodeTextContent: match rendered choices.
      const options = radios.map((r) => r.labels[0]?.innerText.trim() ?? "");
      if (new Set(options).size !== options.length) return null;
      fields.push({
        locator: group.id,
        kind: "radio_group",
        label,
        options,
        required:
          radios.some((r) => r.required || r.getAttribute("aria-required") === "true") ||
          label.includes("*"),
        maxLength: null,
      });
      continue;
    }
    const kind = el.matches("textarea")
      ? "textarea"
      : el.type === "select-one"
        ? "select"
        : el.type === "file"
          ? "file"
          : /^(text|email|tel|url)$/.test(el.type)
            ? "text"
            : null;
    if (!kind || el.labels.length > 1) return null;
    // biome-ignore lint/performance/useDomNodeTextContent: only rendered words count.
    const label = (el.labels[0]?.innerText ?? el.getAttribute("aria-label"))?.trim();
    if (!label || (el.labels[0] && !el.labels[0].getClientRects().length)) return null;
    fields.push({
      locator: el.id,
      kind,
      label,
      required: el.required || el.getAttribute("aria-required") === "true" || label.includes("*"),
      options: Array.from(el.options ?? [], (o) => o.text.trim()),
      maxLength: el.maxLength > 0 ? el.maxLength : null,
    });
  }
  // biome-ignore lint/performance/useDomNodeTextContent: only rendered words count.
  const action = button.innerText.trim();
  if (/^save and continue$/i.test(action) && fields.length)
    return { kind: "fields" as const, fields };
  if (
    /^submit(?: application)?$/i.test(action) &&
    !fields.length &&
    find("h1,h2,[role=heading]").some(
      // biome-ignore lint/performance/useDomNodeTextContent: only rendered words count.
      (h) => h.getClientRects().length && /^review(?: application)?$/i.test(h.innerText.trim()),
    )
  ) {
    // biome-ignore lint/performance/useDomNodeTextContent: only rendered words count.
    return { kind: "review" as const, words: root.innerText };
  }
  return null;
}

export function checkedStep(step: ReturnType<typeof workdayStep>, host: string) {
  if (step?.kind !== "fields") return null;
  const parsed = GenericFormPage.safeParse({
    actionHost: host,
    method: "post",
    fields: step.fields,
  });
  if (
    !parsed.success ||
    parsed.data.fields.some(
      (f) =>
        !f.label ||
        [f.label, ...f.options].some((s) => isDisguisedLabel(s) || /[\p{Cc}\p{Cf}]/u.test(s)),
    )
  )
    return null;
  return parsed.data;
}

export function workdayValue(locator: string) {
  const matches = document.querySelectorAll(
    `[data-automation-id="applyFlowPage"] [id="${locator}"]`,
  );
  const el = matches[0];
  if (el?.matches("fieldset")) {
    const radios = Array.from(el.querySelectorAll("input[type=radio]"));
    return {
      count: matches.length,
      text: null,
      chosen: radios.flatMap((r, i) => (r.checked ? [i] : [])),
    };
  }
  return {
    count: matches.length,
    text: el?.type === "file" ? (el.files?.[0]?.name ?? null) : (el?.value ?? null),
    chosen: el?.type === "select-one" ? [el.selectedIndex] : [],
  };
}
