import { goal } from "./events.js";
import { $, $$ } from "./motion.js";
import "./waitlist.js";

// Share the signup, FAQ and mobile menu without loading the homepage animation engine.
export function bindPanels(showDemo = () => {}, onOpen = () => {}) {
  const modal = $("#site-panel");
  function openPanel(name) {
    for (const panel of $$("article", modal)) {
      panel.hidden = $("h2", panel).id !== name + "-title";
    }
    modal.setAttribute("aria-labelledby", name + "-title");
    if (!modal.open) modal.showModal();
    else $(".dismiss", modal).focus();
    onOpen();
  }
  if (location.hash === "#waitlist") {
    history.replaceState(null, "", location.pathname + location.search);
    goal("waitlist_open");
    openPanel("join");
  }
  modal.addEventListener("click", (e) => {
    if (e.target === modal || e.target.closest(".dismiss")) modal.close();
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest("button,a");
    if (!el) return;
    const { panel, show } = el.dataset;
    if (el.pathname === "/demo/") goal("demo_open");
    if (panel) {
      e.preventDefault();
      if (panel === "join") goal("waitlist_open");
      openPanel(panel);
      return;
    }
    if (show !== undefined) {
      e.preventDefault();
      if (modal.open) modal.close();
      showDemo(show);
    } else if (el.closest(".links")) {
      modal.close();
    }
  });
}
