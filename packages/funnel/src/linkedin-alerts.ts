import { createHash } from "node:crypto";
import {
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

async function reconcile(db: Db, owner: CandidateId, now: Date) {
  const pending = await pendingAlerts(db, owner, now);
  if (!pending.length) return;
  const targets = await alertTargets(db, owner);
  const roles = new Map<string, typeof targets>();
  for (const row of targets) {
    const key = roleKey(row.company, row.title);
    const group = roles.get(key) ?? [];
    group.push(row);
    roles.set(key, group);
  }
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
) {
  const since = alertSince(now);
  const trusted = (m: MessageHeaders) =>
    trustedAlert(m, mailbox) && m.receivedAt >= since && m.receivedAt <= now;
  const seen = new Set((await alertReceipts(db, owner, now)).map((r) => r.digest));
  const ids = await gmail.listIds(`from:${ALERT_SENDER} newer_than:30d -in:spam -in:trash`);
  let processed = 0;
  for (const { id } of ids) {
    const digest = createHash("sha256").update(owner).update(":").update(id).digest("hex");
    if (seen.has(digest)) continue;
    if (processed >= LIMIT) break;
    processed++;
    seen.add(digest);
    // Check metadata before reading any body. A deleted message or an untrusted
    // delivery must not keep the next batch of older messages waiting forever.
    try {
      const headers = await gmail.getHeaders(id);
      if (headers.receivedAt > now) continue;
      if (headers.id === id && trusted(headers)) {
        const mail = await gmail.getFull(id);
        if (mail.id === id && trusted(mail)) {
          await saveAlert(db, owner, digest, mail.receivedAt, alertCards(mail.body));
          continue;
        }
      }
    } catch (error) {
      if (!(error instanceof GmailError && error.status === 404)) throw error;
    }
    await saveAlert(db, owner, digest, now, null);
  }
  // Even without new mail, the board poll may have found a match since last time.
  await reconcile(db, owner, now);
}
