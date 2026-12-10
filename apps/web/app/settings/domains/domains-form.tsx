"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../../src/client-fetch";
import {
  DOMAIN_HINT,
  type DomainCompany,
  domainWords,
  NO_ADDRESS,
} from "../../../src/company-domains";

const REACH = "Couldn't reach Northstar. Nothing changed.";

// One company's saved addresses, each with Remove, and a box to add one (NS-369). Every change
// goes only through the API's session endpoint, which checks it like `jobs domains add`.
export function CompanyDomainsForm({ company }: { company: DomainCompany }) {
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const inputId = `domain-${company.companyId}`;
  const name = company.name === "" ? "this company" : company.name;

  async function change(action: "add" | "remove", value: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch("/api/settings/domains", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId: company.companyId, domain: value, action }),
      });
      const body: unknown = await res.json().catch(() => ({}));
      setMessage(domainWords(action, res.status, body));
      if (res.ok) {
        if (action === "add") setDomain("");
        router.refresh();
      }
    } catch (error) {
      setMessage(isTimeout(error) ? TIMED_OUT_MESSAGE : REACH);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2>{company.name === "" ? "A company with no name" : company.name}</h2>
      {company.domains.length === 0 ? (
        <p className="muted">{NO_ADDRESS}</p>
      ) : (
        <ul className="status-list">
          {company.domains.map((d) => (
            <li key={d}>
              <span>{d}</span>
              <span>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  aria-label={`Remove ${d} from ${name}`}
                  onClick={() => void change("remove", d)}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void change("add", domain);
        }}
      >
        <label htmlFor={inputId}>Add a web address for {name}</label>
        <input
          id={inputId}
          className="field"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="example.com"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        <p className="muted">{DOMAIN_HINT}</p>
        <button type="submit" className="primary" disabled={busy || domain.trim() === ""}>
          Add
        </button>
        <p role="status" aria-live="polite">
          {message}
        </p>
      </form>
    </div>
  );
}
