import "@web/app/globals.css";
import "@web/app/workspace.css";
import "@web/app/applications.css";
import "@web/app/job-grade.css";
import { ProfileSwitch } from "@web/app/settings/send-for-me/profile-switch";
import { PillNav } from "@web/src/pill-nav";
import { ArrowLeft, Moon, RotateCcw, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { career, journey } from "../product";
import { Activity } from "./activity";
import { Career } from "./career";
import { Inbox } from "./inbox";
import { Jobs, Posting } from "./jobs";
import Link, { demoURL, go, Navigation } from "./navigation";
import { Application, Pipeline } from "./pipeline";
import { Review } from "./review";
import { role } from "./roles";
import { act, snapshot, startClock, subscribe } from "./state";
import "./workspace.css";

function Screen({ path, data }) {
  const [route, params] = path.split("?");
  const [, section, id] = route.split("/");
  const { items, now, paused, tasks } = data;
  const item = items.find((i) => i.id === id);
  if (section === "jobs" && id && role(id)) return <Posting job={role(id)} item={item} />;
  if (section === "pipeline" && item) return <Application item={item} now={now} />;
  if (route === "/") return <Activity data={data} />;
  if (section === "pipeline") {
    const query = new URLSearchParams(params);
    return (
      <Pipeline
        key={path}
        items={items}
        now={now}
        lane={query.get("lane")}
        live={query.get("view") === "live"}
      />
    );
  }
  if (section === "approvals")
    return (
      <>
        {paused && (
          <section className="card">
            <p>Sending is paused. You can still review your answers.</p>
            <button type="button" className="secondary" onClick={() => act(null, "pause")}>
              Resume demo sending
            </button>
          </section>
        )}
        <Review items={item ? [item] : items} paused={paused} act={act} now={now} />
      </>
    );
  if (section === "inbox" || section === "interviews")
    return <Inbox interviews={section === "interviews"} items={items} act={act} />;
  if (section === "career-dna" || section === "grow")
    return <Career tasks={tasks} growth={section === "grow"} />;
  if (route === "/settings/send-for-me")
    return (
      <section className="card sample-detail">
        <h1>Send applications for me</h1>
        <p>
          Try the rule on the <Link href="/jobs/github">GitHub job</Link>. Alex already approved its
          answer. The demo shortens the two-minute undo window to ten seconds. No application leaves
          this page.
        </p>
        {paused && (
          <p>
            Sending is paused. <Link href="/health">Resume from Status</Link> to try this rule.
          </p>
        )}
        <ProfileSwitch on={data.automatic} />
        <Link href="/settings">Back to Account</Link>
      </section>
    );
  if (section === "settings")
    return (
      <section className="card sample-detail">
        <h1>Alex Morgan</h1>
        <p>Product designer · Sample profile</p>
        <h2>Job preferences</h2>
        <p>Try a different search for Alex’s next role.</p>
        <div className="sample-actions">
          <Link href="/jobs?q=designer">Designer</Link>
          <Link href="/jobs?q=engineer">Engineer</Link>
          <Link href="/jobs?work=remote">Remote jobs</Link>
        </div>
        <Link href="/settings/send-for-me">Send applications for me</Link>
        <h2>Experience</h2>
        <p>
          Alex has built design systems, researched new user experiences and tested accessible web
          applications.
        </p>
        <Link className="primary" href="/career-dna">
          Explore Career DNA
        </Link>
      </section>
    );
  if (section === "health")
    return (
      <section className="card sample-detail">
        <h1>Status</h1>
        <h2>{data.scanStart ? "Checking sample jobs…" : "Sample jobs checked"}</h2>
        <p>
          Job boards, email alerts and calendar invitations use sample data. The demo has no access
          to your accounts.
        </p>
        <h2>
          {paused
            ? "Sending paused"
            : data.automatic
              ? "Automatic sending on"
              : "Review before sending"}
        </h2>
        <p>
          Pausing returns pending sends to Review.{" "}
          <Link href="/settings/send-for-me">Choose what needs approval</Link>.
        </p>
        <button type="button" className="secondary" onClick={() => act(null, "pause")}>
          {paused ? "Resume sending" : "Pause sending"}
        </button>
        <Link href="/jobs">Back to Jobs</Link>
      </section>
    );
  return <Jobs data={data} params={Object.fromEntries(new URLSearchParams(params))} />;
}

function address() {
  const view = new URLSearchParams(location.search).get("view");
  if (view === "settings/send-for-me") return "/settings/send-for-me";
  if (!view || view === "activity") return "/";
  if (
    view &&
    /^(jobs|approvals|pipeline|inbox|interviews|career-dna|grow|health|settings)(\/[a-z]+)?$/.test(
      view,
    )
  )
    return "/" + view;
  return "/jobs";
}

// A deep link from a product chapter should return to that chapter on exit.
const entry = [...journey, ...career].find((chapter) => "/" + chapter.file === address());
const exit = entry && location.search ? "/product/#" + entry.id : "/product/";

// React mounts the main region once per screen or reset. Leave focus in place while typing.
function enterScreen(main) {
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  // Native anchors activate through clicks, taps and Enter. Keep them inside the sample workspace.
  function intercept(event) {
    const link = event.target.closest("a");
    if (!link || event.defaultPrevented) return;
    const href = link.getAttribute("href");
    if (href?.startsWith("#dna-")) {
      event.preventDefault();
      const target = document.getElementById(href.slice(1));
      if (target) {
        target.open = true;
        target.querySelector("summary").focus();
      }
    } else if (href?.startsWith("/pipeline/")) {
      event.preventDefault();
      go(href);
    }
  }
  main.addEventListener("click", intercept);
  return () => main.removeEventListener("click", intercept);
}

function App() {
  const data = useSyncExternalStore(subscribe, snapshot);
  const [path, setPath] = useState(address);
  const [version, setVersion] = useState(0);
  const savedJobs = useRef("/jobs");
  const current = path.split("?")[0];
  const { items, night } = data;
  const alerts = {
    review: items.filter((i) => i.stage === "review").length,
    inbox: items.some((i) => i.stage === "sent" && !i.read),
    status: data.paused ? "paused" : data.scanStart ? "scanning" : "healthy",
  };
  const router = { push: go, refresh: () => {}, alerts };
  useEffect(() => {
    function navigate({ detail: { next, options, anchor } }) {
      if (next.split("?")[0] === "/jobs") savedJobs.current = next;
      const method = options.replace ? "replaceState" : "pushState";
      history[method](null, "", demoURL(next));
      setPath(next);
      if (anchor === "matched-jobs")
        requestAnimationFrame(() => {
          const heading = document.getElementById(anchor);
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        });
      else if (options.scroll !== false && next === current) window.scrollTo(0, 0);
    }
    function pop() {
      const next = address();
      setPath(next === "/jobs" ? savedJobs.current : next);
    }
    window.addEventListener("demo:navigate", navigate);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("demo:navigate", navigate);
      window.removeEventListener("popstate", pop);
    };
  }, [current]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = night ? "dark" : "light";
  }, [night]);
  return (
    <Navigation.Provider value={router}>
      <aside className="sandbox-strip" aria-label="Demo controls">
        <a href={exit} className="leave">
          <ArrowLeft size={15} /> <span>Exit demo</span>
        </a>
        <strong>
          Interactive demo <span>·</span> Sample data <span>·</span> Nothing is sent
        </strong>
        <div>
          <button
            type="button"
            aria-label={night ? "Light mode" : "Dark mode"}
            onClick={() => act(null, "theme")}
          >
            {night ? <Sun /> : <Moon />}
          </button>
          <button
            type="button"
            onClick={() => {
              act(null, "reset");
              setVersion((n) => n + 1);
              savedJobs.current = "/jobs";
              go("/", { replace: true });
            }}
          >
            <RotateCcw /> Reset
          </button>
          <a className="early" href="/#waitlist">
            Join the waitlist
          </a>
        </div>
      </aside>
      <header className="top-bar">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true" />
          Northstar
        </Link>
        <PillNav current={current} health="healthy" />
      </header>
      <main
        tabIndex={-1}
        key={version + current}
        ref={enterScreen}
        className={
          "page" + (["/jobs", "/pipeline", "/career-dna"].includes(current) ? " page-wide" : "")
        }
      >
        <Screen path={path} data={data} />
      </main>
    </Navigation.Provider>
  );
}
startClock();
createRoot(document.getElementById("sandbox")).render(<App />);
