import { goal, studyHeaders } from "./events.js";
import { $, reveal } from "./motion.js";

const form = $(".join form");
const submit = $("[type=submit]", form);
const email = $("#email");
const notice = $(".join .notice");
const label = $("span", submit);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled || form.hidden) return;
  submit.disabled = true;
  email.readOnly = true;
  label.textContent = "Joining…";
  notice.textContent = "";
  notice.classList.remove("error");
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 12000);
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { ...studyHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.value, website: form.elements.website.value }),
      signal: timeout.signal,
      redirect: "error",
    });
    if (response.status === 400) {
      notice.classList.add("error");
      notice.textContent = "Check your email address and try again.";
      if (!form.closest("article").hidden) email.focus();
      return;
    }
    if (!response.ok || (await response.json()).ok !== true) throw new Error("Signup unavailable");
    goal("waitlist_confirmed");
    form.reset();
    form.hidden = true;
    $("#join-title").textContent = "You’re on the list!";
    notice.textContent =
      form.dataset.preview !== "true"
        ? "If we can offer you early access, we’ll email you."
        : "Test signup saved locally. No email will be sent.";
    reveal(notice);
    if (form.closest("dialog").open && !form.closest("article").hidden)
      $(".explore").focus({ preventScroll: true });
  } catch {
    notice.classList.add("error");
    notice.textContent = "We couldn’t confirm your signup. Please try again in a moment.";
  } finally {
    clearTimeout(timer);
    submit.disabled = false;
    email.readOnly = false;
    label.textContent = "Join the waitlist";
  }
});
