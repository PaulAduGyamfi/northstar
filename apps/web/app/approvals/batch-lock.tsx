"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PackageAnswer } from "../../src/approvals";
import { apiFetch } from "../../src/client-fetch";

export function BatchLock({
  lock,
  onChange,
}: {
  lock: NonNullable<PackageAnswer["lock"]>;
  onChange?: () => Promise<void>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const locked = !lock.locked;
      const response = await apiFetch("/api/approvals/answer-locks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: lock.key, revision: lock.revision, locked }),
      });
      if (!response.ok || (await response.json()).locked !== locked) {
        setMessage("Couldn’t confirm the change. Refresh and check the answer again.");
        return;
      }
      setMessage(locked ? "Verified for batch review." : "Removed from batch review.");
      await onChange?.();
      router.refresh();
    } catch {
      setMessage("Couldn’t confirm the change. Refresh and check the answer again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="preview-actions">
      <button type="button" className="secondary" disabled={busy} onClick={() => void save()}>
        {busy ? "Saving…" : lock.locked ? "Remove batch lock" : "Verify & lock for batch"}
      </button>
      <span role="status">
        {message ||
          (lock.locked
            ? "Verified for batch review."
            : "Only this exact question and answer qualify. You still approve each batch.")}
      </span>
    </div>
  );
}
