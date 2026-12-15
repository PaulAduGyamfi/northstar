import { createHash } from "node:crypto";
import {
  alertCoverage,
  alertReceipts,
  alertSince,
  alertTargets,
  type Db,
  linkAlert,
  pendingAlerts,
  saveAlert,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import {
  ALERT_SENDER,
  alertCards,
  type GmailClient,
  GmailError,
  type MessageHeaders,
  trustedAlert,
} from "@northstar/inbox";
import { nameKey } from "@northstar/sources";

const LIMIT = 20;
const roleKey = (company: string | null, title: string | null) =>
  JSON.stringify([nameKey(company).replaceAll(" ", ""), nameKey(title)]);
// Do not treat a shared country, a missing location or "Remote" alone as a city match.
function compatible(a: string, b: string | null) {
  const place = (s: string | null) =>
    nameKey(s).replace(/\b(?:united states(?: of america)?|usa)\b/g, "us");
  const x = place(a),
    y = place(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const trimCountry = (s: string) => s.replace(/ us$/, "");
  return trimCountry(x) === trimCountry(y);
}

async function employerIndex(db: Db, owner: CandidateId) {
  const targets = await alertTargets(db, owner);
  const roles = new Map<string, typeof targets>();
  for (const row of targets) {
    const key = roleKey(row.company, row.title);
    const group = roles.get(key) ?? [];
    group.push(row);
    roles.set(key, group);
  }
  return roles;
}

type EmployerIndex = Awaited<ReturnType<typeof employerIndex>>;

async function linkMatches(
  db: Db,
  owner: CandidateId,
  pending: Awaited<ReturnType<typeof pendingAlerts>>,
  roles: EmployerIndex,
) {
  for (const lead of pending) {
    const hits = roles
      .get(roleKey(lead.company, lead.title))
      ?.filter((row) => compatible(lead.location, row.location));
    const only = hits?.[0];
    if (only && hits?.length === 1) await linkAlert(db, owner, lead.postingId, only.id);
  }
}

export async function importAlerts(
  db: Db,
  owner: CandidateId,
  gmail: Pick<GmailClient, "listIds" | "getHeaders" | "getFull">,
  mailbox: string,
  now: Date,
  options: {
    manual?: boolean;
    onProgress?: (progress: { checked: number; total: number }) => void;
  } = {},
) {
  const since = alertSince(now);
  const trusted = (m: MessageHeaders) =>
    trustedAlert(m, mailbox) && m.receivedAt >= since && m.receivedAt <= now;
  // listIds follows every Gmail page. Deduplicate the snapshot before counting
  // progress, even if mail arrived while Gmail was returning pages.
  const hits = await gmail.listIds(`from:${ALERT_SENDER} newer_than:30d -in:spam -in:trash`);
  const ids = new Set(hits.map(({ id }) => id));
  const total = ids.size;
  const limit = options.manual ? total : LIMIT;
  const receipts = new Map((await alertReceipts(db, owner, now)).map((r) => [r.digest, r.cards]));
  type Delivery = { id: string; digest: string; previousDigest?: string };
  const fresh: Delivery[] = [];
  const recheck: Delivery[] = [];
  let checked = 0;
  for (const id of ids) {
    const previousDigest = createHash("sha256").update(owner).update(":").update(id).digest("hex");
    const digest = createHash("sha256").update("alerts:v2:").update(previousDigest).digest("hex");
    const cards = receipts.get(digest);
    if (cards !== undefined) {
      // Check now can recover missed cards or a formerly ignored delivery.
      // Update that receipt in place and never reread a successful v2 message.
      if (options.manual && cards <= 0) recheck.push({ id, digest, previousDigest: digest });
      else checked++;
    } else if (receipts.has(previousDigest)) {
      // The prior parser also missed cards in otherwise successful messages.
      if (recheck.length < limit) recheck.push({ id, digest, previousDigest });
    } else if (fresh.length < limit) fresh.push({ id, digest });
  }

  async function read({ id, digest, previousDigest }: Delivery) {
    // Check metadata before reading any body. A deleted message or an untrusted
    // delivery must not keep the next batch of older messages waiting forever.
    try {
      const headers = await gmail.getHeaders(id);
      if (headers.receivedAt > now) return;
      if (headers.id === id && trusted(headers)) {
        const mail = await gmail.getFull(id);
        if (mail.id === id && trusted(mail)) {
          return saveAlert(
            db,
            owner,
            digest,
            mail.receivedAt,
            alertCards(mail.body),
            previousDigest,
          );
        }
      }
    } catch (error) {
      if (!(error instanceof GmailError && error.status === 404)) throw error;
    }
    await saveAlert(db, owner, digest, now, null, previousDigest);
  }
  // Keep Gmail reads sequential and credit each delivery only after its
  // transaction finishes. New mail still gets the scheduled budget first.
  let roles: EmployerIndex | undefined;
  let matchLive = options.manual;
  options.onProgress?.({ checked, total });
  for (const delivery of [...fresh, ...recheck].slice(0, limit)) {
    const cards = await read(delivery);
    if (matchLive && cards?.length) {
      try {
        roles ??= await employerIndex(db, owner);
        await linkMatches(db, owner, cards, roles);
      } catch {
        // The receipt is committed. Keep importing mail and retry any
        // unresolved cards with a fresh board snapshot at the end.
        matchLive = false;
      }
    }
    checked++;
    options.onProgress?.({ checked, total });
  }
  // Even without new mail, the board poll may have found a match since last time.
  const pending = await pendingAlerts(db, owner, now);
  if (pending.length) await linkMatches(db, owner, pending, await employerIndex(db, owner));
  const { unique } = await alertCoverage(db, owner, now);
  return { checked, total, listings: unique };
}
