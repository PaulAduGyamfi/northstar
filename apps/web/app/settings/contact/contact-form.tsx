"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  type Contact,
  contactBody,
  type ContactForm as Form,
  initialForm,
  saveWords,
} from "../../../src/contact-settings";

// The contact details form (NS-298 slice 1): four boxes and Save. It goes only through the API's
// session endpoint, which checks the values like `profile contact set`; the save shows in the feed.
export function ContactForm({
  contact,
  suggestion,
  onSaved,
}: {
  contact: Contact | null;
  suggestion?: Partial<Contact> | undefined;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(initialForm(contact ?? suggestion ?? null));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  async function save() {
    setBusy(true);
    setLines([]);
    try {
      const res = await apiFetch("/api/settings/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: contactBody(form),
      });
      const body = (await res.json().catch(() => ({}))) as { saved?: unknown; error?: unknown };
      if (res.ok && typeof body.saved !== "boolean") {
        setFailed(true);
        setLines(["We couldn’t check the save. Your edits are still here."]);
        return;
      }
      setFailed(!res.ok);
      setLines(saveWords(res.status, res.ok ? body.saved === true : null, body.error));
      if (res.ok) {
        router.refresh();
        onSaved?.();
      }
    } catch (error) {
      setFailed(true);
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar. Not saved."]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {!contact && suggestion ? (
        <p className="muted">We found these details on your resume. Check them before you save.</p>
      ) : null}
      <label htmlFor="contact-first">First name</label>
      <input
        id="contact-first"
        className="field"
        autoComplete="given-name"
        required
        maxLength={100}
        value={form.firstName}
        onChange={set("firstName")}
      />
      <label htmlFor="contact-last">Last name</label>
      <input
        id="contact-last"
        className="field"
        autoComplete="family-name"
        required
        maxLength={100}
        value={form.lastName}
        onChange={set("lastName")}
      />
      <label htmlFor="contact-email">Email</label>
      <input
        id="contact-email"
        className="field"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        value={form.email}
        onChange={set("email")}
      />
      <label htmlFor="contact-phone">Phone (you can leave this empty)</label>
      <input
        id="contact-phone"
        className="field"
        type="tel"
        autoComplete="tel"
        maxLength={40}
        value={form.phone}
        onChange={set("phone")}
      />
      {lines.length > 0 ? (
        <div className={failed ? "error" : "muted"} role={failed ? "alert" : "status"}>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : onSaved ? "Save and continue" : "Save"}
      </button>
    </form>
  );
}
