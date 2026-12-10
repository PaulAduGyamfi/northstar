"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type Address,
  addressBody,
  addressSaveWords,
  type AddressForm as Form,
  initialAddressForm,
} from "../../../src/address-settings";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";

// The postal address form (NS-391): seven boxes and Save, through the API's session endpoint,
// which checks the values with `setAddress`; the save shows in the feed.
export function AddressForm({ address }: { address: Address | null }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(initialAddressForm(address));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  async function save() {
    setBusy(true);
    setLines([]);
    try {
      const res = await apiFetch("/api/settings/address", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: addressBody(form),
      });
      const body = (await res.json().catch(() => ({}))) as { saved?: unknown; error?: unknown };
      setFailed(!res.ok);
      setLines(addressSaveWords(res.status, res.ok ? body.saved === true : null, body.error));
      if (res.ok) router.refresh();
    } catch (error) {
      setFailed(true);
      setLines([isTimeout(error) ? TIMED_OUT_MESSAGE : "Couldn't reach Northstar. Not saved."]);
    } finally {
      setBusy(false);
    }
  }

  // One box: its label, autofill hint and limit.
  const box = (key: keyof Form, label: string, autoComplete: string, max: number, need = true) => (
    <>
      <label htmlFor={`address-${key}`}>{label}</label>
      <input
        id={`address-${key}`}
        className="field"
        autoComplete={autoComplete}
        required={need}
        maxLength={max}
        value={form[key]}
        onChange={set(key)}
      />
    </>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {box("addressLine1", "Street", "address-line1", 200)}
      {box("addressLine2", "Second line (you can leave this empty)", "address-line2", 200, false)}
      {box("city", "City", "address-level2", 100)}
      {box("region", "State", "address-level1", 100)}
      {box("postalCode", "ZIP code", "postal-code", 20)}
      {box("county", "County (you can leave this empty)", "off", 100, false)}
      {box("country", "Country", "country-name", 100)}
      {lines.length > 0 ? (
        <div className={failed ? "error" : "muted"} role={failed ? "alert" : "status"}>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      <button type="submit" className="primary" disabled={busy}>
        Save
      </button>
    </form>
  );
}
