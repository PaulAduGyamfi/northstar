import { z } from "zod";
import { type Mode, type Proposal, proposal } from "./index.js";
export type BadgeTarget = {
  sourceKind: "credly" | "accredible";
  id: string;
  profile: boolean;
  url: string;
};
export function badgeTarget(raw: string): BadgeTarget | null {
  if (raw.length > 350) return null;
  const credly =
    /^https:\/\/(?:www\.)?credly\.com\/(badges|users)\/([a-zA-Z0-9_-]{1,100})(?:\/(?:public_url|badges))?\/?$/.exec(
      raw,
    );
  if (credly?.[2]) {
    const id = credly[2],
      profile = credly[1] === "users";
    return {
      sourceKind: "credly",
      id,
      profile,
      url:
        "https://www.credly.com/" +
        (profile ? "users/" + id + "/badges" : "badges/" + id) +
        ".json",
    };
  }
  const other = /^https:\/\/(?:www\.)?credential\.net\/([a-zA-Z0-9_-]{1,100})\/?$/.exec(raw);
  if (!other?.[1]) return null;
  return {
    sourceKind: "accredible",
    profile: false,
    id: other[1],
    url: "https://www.credential.net/" + other[1],
  };
}
const obj = z.record(z.string(), z.unknown());
function record(v: unknown) {
  return obj.safeParse(v).data ?? {};
}
function name(v: unknown) {
  return typeof v === "string" ? v : record(v).name;
}
function date(v: unknown) {
  return typeof v === "string" &&
    (z.iso.date().safeParse(v).success || z.iso.datetime({ offset: true }).safeParse(v).success)
    ? v.slice(0, 10)
    : undefined;
}
export function badgeRows(target: BadgeTarget, input: unknown, email: string) {
  const data = record(input).data ?? input;
  const rows = target.profile && Array.isArray(data) ? data.slice(0, 50) : [data];
  const out: { item: Proposal; mode: Mode }[] = [];
  for (const row of rows) {
    const r = record(row),
      b = record(r.badge_template ?? r.badge ?? r.group),
      issuer = record(r.issuer);
    if (
      r.revoked ||
      r.revoked_at ||
      r.revokedAt ||
      r.expired ||
      r.is_expired ||
      r.is_revoked ||
      r.public === false
    )
      continue;
    if (
      [r.state, r.status].some(
        (state) =>
          state !== undefined &&
          (typeof state !== "string" || !["accepted", "issued", "active"].includes(state)),
      )
    )
      continue;
    const id = r.id ?? r.uuid;
    if (typeof id !== "string") continue;
    if (!id || (!target.profile && id !== target.id && id !== target.url)) continue;
    const skills = b.skills ?? r.skills ?? b.tags;
    const dates = [
      r.expires_at_date,
      r.expires,
      r.expired_on,
      r.expires_at,
      r.expiresAt,
      r.expirationDate,
      r.validUntil,
    ].filter((value) => value != null);
    if (dates.some((v) => !date(v))) continue;
    const expires = dates.map(date).sort()[0];
    const parsed = proposal.safeParse({
      sourceKind: target.sourceKind,
      externalId: target.profile ? id : target.id,
      title: b.name ?? r.name,
      issuer:
        name(b.issuer ?? r.issuer) ??
        record(
          issuer.entities && Array.isArray(issuer.entities)
            ? record(issuer.entities[0]).entity
            : null,
        ).name,
      issuedAt: date(r.issued_at_date ?? r.issuedOn ?? r.issued_on),
      expiresAt: date(expires),
      skills: Array.isArray(skills) ? Array.from(new Set(skills.map(name))) : [],
    });
    if (!parsed.success || !parsed.data.issuer || !parsed.data.issuedAt) continue;
    const recipient = record(r.recipient);
    const identity = recipient.hashed !== true ? (recipient.identity ?? r.recipient_email) : null;
    const matched =
      email.includes("@") &&
      typeof identity === "string" &&
      identity.toLowerCase() === email.trim().toLowerCase();
    out.push({ item: parsed.data, mode: matched ? "verified" : "public_record" });
  }
  return out;
}
