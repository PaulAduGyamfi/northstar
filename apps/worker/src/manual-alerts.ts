import {
  connectDb,
  type Db,
  loadDbConfig,
  readGoogleGrantStatus,
  soleCandidate,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { importAlerts } from "@northstar/funnel";
import { createGmailClient, GmailAccess } from "@northstar/inbox";
import type { GoogleReadsPorts } from "./activities/google-reads.js";
import { googleReads } from "./config.js";
import { googleReadGuard, googleReadsPorts, pausableReads } from "./wiring.js";

type Progress = { checked: number; total: number };

// Check now uses the same stored read grant and breakers as the inbox worker.
// It never starts the classifier, moves the inbox cursor or asks for consent.
export async function scanLinkedInAlerts(
  db: Db,
  owner: CandidateId,
  ports: Pick<GoogleReadsPorts, "ready" | "access">,
  progress: (counts: Progress) => void,
) {
  const guard = pausableReads(googleReadGuard(db, owner));
  if (!(await guard.isOn("source:feed"))) return { state: "feeds_paused" };
  if (!(await guard.isOn("google_reads"))) return { state: "reads_paused" };
  if (!ports.ready("inbox")) return { state: "setup" };
  const access = await ports.access(owner);
  switch (access.kind) {
    case "paused":
      return { state: "reads_paused" };
    case "not_connected": {
      const grant = await readGoogleGrantStatus(db, owner);
      return { state: grant.connected && grant.broken ? "reconnect" : "connect" };
    }
    case "broken":
      return { state: "reconnect" };
    case "unreadable":
    case "client_refused":
      return { state: "setup" };
    case "ok":
      break;
    default:
      return { state: "failed" };
  }

  const gmail = createGmailClient({
    access: new GmailAccess(access.token.value()),
    fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    random: Math.random,
    guard: {
      ...guard,
      // Hundreds of alerts can span minutes. Check both switches again
      // before each page, header and body, including after the token swap.
      acquire: async (dependency) => {
        if (!(await guard.isOn("source:feed"))) {
          return { allowed: false, retryAt: new Date(), lastError: "feeds_paused" };
        }
        return guard.acquire(dependency);
      },
    },
  });
  try {
    const mailbox = await gmail.profileAddress();
    const counts = await importAlerts(db, owner, gmail, mailbox, new Date(), {
      manual: true,
      onProgress: progress,
    });
    return { state: "done", ...counts };
  } catch {
    if (!(await guard.isOn("source:feed"))) return { state: "feeds_paused" };
    if (!(await guard.isOn("google_reads"))) return { state: "reads_paused" };
    return { state: "failed" };
  }
}

export async function manualAlerts(
  env: Record<string, string | undefined>,
  progress: (counts: Progress) => void,
) {
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    const ports = googleReadsPorts(
      db,
      { googleReads: googleReads(env), draftingLlm: null, featureEnv: {} },
      () => {},
    );
    return await scanLinkedInAlerts(db, await soleCandidate(db), ports, progress);
  } finally {
    await close();
  }
}
