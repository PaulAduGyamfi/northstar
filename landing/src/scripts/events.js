const variant = document.documentElement.dataset.study;
const key = "northstar:headline";
const actions = ["visit", "demo_open", "waitlist_open"];

export function studyHeaders() {
  try {
    if (variant && sessionStorage.getItem(key) === variant) return { "X-Headline": variant };
  } catch {
    // Blocked tab storage must never break the demo or waitlist.
  }
  return {};
}

export function goal(name) {
  window.dispatchEvent(
    new CustomEvent("northstar:goal", { detail: { name, headline: variant || "A" } }),
  );
  const arm = studyHeaders();
  if (!arm["X-Headline"] || !actions.includes(name)) return;
  try {
    const flag = `${key}:${name}`;
    if (sessionStorage.getItem(flag)) return;
    sessionStorage.setItem(flag, "1");
    // No retries or identifiers. A missed event is preferable to double-counting.
    fetch("/api/study", {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "origin",
      headers: { ...arm, "X-Goal": name },
      redirect: "error",
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Measurement is optional.
  }
}

if (variant) goal("visit");
