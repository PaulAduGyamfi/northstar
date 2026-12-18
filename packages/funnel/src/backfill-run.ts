import { type Db, knownGmailIds, readFunnelMessages, saveFunnelMessages } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { createGmailClient, GmailAccess, mailClassifyRoute } from "@northstar/inbox";
import type { CallGuard, LlmGateway } from "@northstar/llm";
import { type BackfillCounts, type BackfillOptions, emptyCounts, runBackfill } from "./backfill.js";

// One run of `funnel backfill` with a Gmail token its caller holds (NS-510): the command asks
// for consent each run (ADR-0014), the app uses the stored read-only grant (ADR-0040). The same
// steps, store and route as the command; nothing here asks for consent or keeps the token past
// the run.

// The stored grant's pause switch, the same name packages/gateways uses.
const GOOGLE_READS = "google_reads";

export type BackfillRunDeps = {
  db: Db;
  candidateId: CandidateId;
  // The stored kill switches and breakers: the gmail and anthropic breakers, agent:mail-classify.
  guard: CallGuard;
  gateway: LlmGateway;
  // A read-only Gmail access token, used for this run only.
  accessToken: string;
};

// Pausing Gmail and Calendar reads stops a backfill under way, as it stops the worker's reads:
// each Gmail read asks the `google_reads` switch first and is held back like an open breaker.
export function pausableGmail(guard: CallGuard): CallGuard {
  return {
    ...guard,
    acquire: async (dependency) => {
      if (dependency === "gmail" && !(await guard.isOn(GOOGLE_READS))) {
        return { allowed: false, retryAt: new Date(), lastError: "google_reads_paused" };
      }
      return guard.acquire(dependency);
    },
  };
}

export async function runBackfillWith(
  deps: BackfillRunDeps,
  options: BackfillOptions,
  counts: BackfillCounts = emptyCounts(),
): Promise<BackfillCounts> {
  const { db, candidateId } = deps;
  return runBackfill(
    {
      gmail: createGmailClient({
        access: new GmailAccess(deps.accessToken),
        fetch,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        random: Math.random,
        guard: pausableGmail(deps.guard),
      }),
      gateway: deps.gateway,
      route: mailClassifyRoute(),
      store: {
        knownIds: (ids) => knownGmailIds(db, candidateId, ids),
        save: async (m) => {
          await saveFunnelMessages(db, candidateId, [m]);
        },
        messages: () => readFunnelMessages(db, candidateId),
      },
      // The app shows counts only; the command's lines stay in the command.
      print: () => {},
    },
    options,
    counts,
  );
}
