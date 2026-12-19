import { ChevronDown, ShieldCheck } from "lucide-react";
import type { ComponentProps } from "react";
import { GoogleIntegration } from "../../src/google-integration";
import styles from "./inbox.module.css";

// Keep setup, pause and unavailable states in view. Routine permission details
// can sit behind a single disclosure without hiding the separate work alerts.
export function GoogleAccess(props: ComponentProps<typeof GoogleIntegration>) {
  const { state, writes, health } = props;
  const connected =
    state?.status === "connected" &&
    writes?.status === "connected" &&
    writes.waiting &&
    health?.overall === "healthy" &&
    !health.subsystems.some(
      (s) =>
        s.kind === "switch" &&
        s.health === "down" &&
        ["google_writes", "gmail_drafts", "calendar_writes"].includes(s.subsystem),
    );
  if (!connected) return <GoogleIntegration {...props} />;
  return (
    <details className={styles.access}>
      <summary>
        <ShieldCheck size={16} aria-hidden="true" />
        {props.context === "mail" ? "Gmail connected" : "Calendar connected"}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <GoogleIntegration {...props} />
    </details>
  );
}
