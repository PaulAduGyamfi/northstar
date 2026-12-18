const key = "northstar:headline";
document.getElementById("enroll")?.addEventListener("click", () => {
  try {
    const current = sessionStorage.getItem(key);
    const arm = current === "A" || current === "B" ? current : Math.random() < 0.5 ? "A" : "B";
    sessionStorage.setItem(key, arm);
    location.replace(`/study/${arm.toLowerCase()}/`);
  } catch {
    location.replace("/");
  }
});

document.getElementById("leave-study")?.addEventListener("click", () => {
  try {
    sessionStorage.removeItem(key);
    for (const action of ["visit", "demo_open", "waitlist_open"])
      sessionStorage.removeItem(`${key}:${action}`);
  } catch {
    // The ordinary homepage never sends study metrics.
  }
});
