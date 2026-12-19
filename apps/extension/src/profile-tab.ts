// Paul's own LinkedIn profile, read from the tab he has open, after his click (NS-530 slice 7b).
// Nothing here loads a page or sends a request: the popup sends the three yes/no facts to
// Northstar through profile-tab-send.ts. No text from the page ever leaves this tab.

export type TabFacts = { headline: boolean; about: boolean; featured: boolean };

// Why a read gave no facts: someone else's profile, or a page that isn't a readable profile.
export type TabRefusal = "not_own" | "stop";

// The profile's own address: https://www.linkedin.com/in/<name>/, never a sub-page such as
// /in/<name>/details/skills/. LinkedIn often adds a tracking query, which is allowed.
export function profileTabUrl(raw: string | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.origin !== "https://www.linkedin.com" || url.username || url.password) return null;
  if (!/^\/in\/[^/]{1,100}\/?$/.test(url.pathname)) return null;
  return raw;
}

// Chrome serializes this function into the tab's main frame (`executeScript`), so it must stay
// self-contained. It answers three booleans and never returns, stores or logs any page text.
export function readProfileTab(source: string): TabFacts | TabRefusal {
  const visible = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // The tab moved on after the click: read nothing.
  if (location.href !== source || location.origin !== "https://www.linkedin.com") return "stop";
  // A sign-in wall or a check: never touch it.
  const blocked = document.querySelectorAll(
    'input[type="password"], iframe[src*="captcha" i], form[action*="/checkpoint/"], .authwall',
  );
  if (Array.from(blocked).some(visible)) return "stop";
  const main = document.querySelector("main");
  const name = main?.querySelector("h1");
  if (!main || !name || !visible(name)) return "stop";
  const words = (el: Element) =>
    // biome-ignore lint/performance/useDomNodeTextContent: innerText is what Paul sees; textContent would count LinkedIn's hidden screen-reader copies.
    ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  const top = name.closest("section");
  if (!top) return "stop";
  // LinkedIn shows "Add profile section" only to the profile's owner, as a button in the top
  // card: without it this is someone else's profile, and their gaps must never be stored as
  // Paul's. Only the top card's buttons count: a link elsewhere (a Featured item's title) is
  // words someone else chose.
  const own = Array.from(top.querySelectorAll("button")).some(
    (el) =>
      visible(el) && /^add profile section$/i.test(el.getAttribute("aria-label") ?? words(el)),
  );
  if (!own) return "not_own";
  // The headline is the line under the name in the top card. No such line at all means
  // LinkedIn's layout changed: stop rather than store a false "no headline".
  const headline = top.querySelector(".text-body-medium");
  if (!headline) return "stop";
  // A section is found by its anchor's id, as LinkedIn marks them.
  const section = (id: string) => {
    const found = main.querySelector(`[id="${id}"]`)?.closest("section");
    return found && visible(found) ? found : null;
  };
  // Every profile shows Experience: without its anchor the section marks changed, so a missing
  // About or Featured would be a guess. Stop rather than store false gaps.
  if (!section("experience")) return "stop";
  const about = section("about");
  // About counts only when it says something beyond its heading and its buttons (letters
  // counted without spaces, which the browser adds between blocks).
  const letters = (el: Element) => words(el).replace(/\s/g, "").length;
  const aboutSays = (s: Element) =>
    letters(s) >
    Array.from(s.querySelectorAll("h2, button")).reduce((sum, el) => sum + letters(el), 0);
  return {
    headline: visible(headline) && words(headline).length > 0,
    about: !!about && aboutSays(about),
    featured: section("featured") !== null,
  };
}
