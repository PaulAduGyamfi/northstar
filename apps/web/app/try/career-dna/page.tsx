import { ShieldCheck } from "lucide-react";
import { webConfig } from "../../../src/config";
import { ThemeSwitch } from "../../../src/theme-switch";
import { CONSENT_LINES, waitlistHref } from "../../../src/try-dna";
import styles from "./try.module.css";
import { TryForm } from "./try-form";

// The public Career DNA preview (NS-540, ADR-0086 items 2, 8 and 10): the web app's one page for
// a visitor who isn't signed in, apart from sign-in. Outside AppShell, it reads no session and
// shows nothing of Paul's. While the preview is off, the upload answers that it isn't open.
export default function TryCareerDnaPage() {
  return (
    <main className="welcome">
      <ThemeSwitch />
      <div className="welcome-panel">
        <div className="flight" aria-hidden="true" />
        <section className="welcome-form">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            Northstar
          </div>
          <h1>See your Career DNA</h1>
          <p className="muted">Upload a resume and see your strengths in a minute.</p>
          <ul className={styles.consent}>
            {CONSENT_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <TryForm waitlist={waitlistHref(webConfig().waitlistUrl)} />
          <small>
            <ShieldCheck size={17} aria-hidden="true" />
            Nothing you upload is saved.
          </small>
        </section>
      </div>
    </main>
  );
}
