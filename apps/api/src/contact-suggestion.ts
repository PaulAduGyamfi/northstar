import { createHash } from "node:crypto";
import type { ContactDetails } from "@northstar/domain";

// Treat the header as untrusted input. Suggestions are only ever displayed in an
// editable form. The regular contact command still owns validation and storage.
export function suggestContact(text: string): Partial<ContactDetails> {
  const lines = text
    .slice(0, 1600)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 7);
  const header = lines.join("\n");
  const emails = Array.from(new Set(header.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) ?? []));
  const phones = Array.from(
    new Set(
      (header.match(/(?<![\d.])\+?\(?\d[\d ().-]{7,35}\d(?![\d.])/g) ?? []).filter((phone) => {
        const digits = phone.replace(/\D/g, "").length;
        return digits >= 10 && digits <= 15 && !/\d{4}\s*-\s*\d{4}/.test(phone);
      }),
    ),
  );
  const out: Partial<ContactDetails> = {};
  if (emails.length === 1 && emails[0] && emails[0].length <= 254) out.email = emails[0];
  if (phones.length === 1 && phones[0]) out.phone = phones[0];
  const name = lines[0]?.match(
    /^([\p{L}][\p{L}\p{M}’'.-]{0,99})\s+([\p{L}][\p{L}\p{M}’'.-]{0,99})$/u,
  );
  if (
    name?.[1] &&
    name[2] &&
    !/\b(?:developer|senior|engineer|software|manager|analyst|designer|resume|summary|profile|experience|curriculum|contact|scientist|architect|consultant)\b/i.test(
      name[0],
    )
  ) {
    out.firstName = name[1];
    out.lastName = name[2];
  }
  return out;
}

// One volatile suggestion, never raw text. Check the active candidate and source
// on every read, including after a replacement, removal or failed import.
export function contactHints() {
  let last: { owner: string; hash: string; value: Partial<ContactDetails> } | undefined;
  return {
    note(owner: string, text: string) {
      last = {
        owner,
        hash: createHash("sha256").update(text).digest("hex"),
        value: suggestContact(text),
      };
    },
    find(owner: string, hash: string | null) {
      return last?.owner === owner && last.hash === hash ? last.value : undefined;
    },
  };
}
