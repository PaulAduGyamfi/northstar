"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "./client-fetch";

export function DocumentReadiness() {
  const [ready, setReady] = useState<boolean | null | "loading">("loading");
  useEffect(() => {
    let active = true;
    void apiFetch("/api/profile/resume-readiness")
      .then(async (r) => {
        const b = await r.json();
        if (active) setReady(r.ok && typeof b.docxLayout === "boolean" ? b.docxLayout : null);
      })
      .catch(() => {
        if (active) setReady(null);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="card">
      <h2>Word file checks</h2>
      <p>
        {ready === "loading"
          ? "Checking Word file tools…"
          : ready === null
            ? "Could not check Word file tools yet."
            : ready
              ? "LibreOffice is ready on this computer. Northstar can check Word edits before using them."
              : "LibreOffice is missing or could not run. Northstar will use your Word file as uploaded without edits."}
      </p>
      <p className="muted">
        This checks the tool, not your file. Check the exact attachment before you approve an
        application.
      </p>
    </section>
  );
}
