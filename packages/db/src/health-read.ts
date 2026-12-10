import { type CandidateId, type SystemHealth, systemHealth } from "@northstar/domain";
import { and, eq, isNull } from "drizzle-orm";
import { readBreakers } from "./breaker-write.js";
import type { Db } from "./db.js";
import { searchPreference } from "./fit-schema.js";
import { readGoogleGrantStatus } from "./google-grant-write.js";
import { readKillSwitches } from "./kill-switch-write.js";
import { profileSource } from "./profile-schema.js";
import { inSpan } from "./resilience-event.js";
import { listWatches } from "./watch-write.js";
import { readWorkerHeartbeats } from "./worker-health-write.js";

// The health model (RES-013) over stored state: breakers and kill switches (NS-126) and board
// watches (NS-115). Read-only. If Postgres is down this throws, and the caller shows the whole
// system as down: nothing else can be known then.
export async function readSystemHealth(db: Db, candidateId: CandidateId): Promise<SystemHealth> {
  return inSpan("health.read", {}, async (span) => {
    const [breakers, switches, watches, workers, grant, scoring] = await Promise.all([
      readBreakers(db, candidateId),
      readKillSwitches(db, candidateId),
      listWatches(db, candidateId),
      readWorkerHeartbeats(db, candidateId),
      // The stored Gmail and Calendar sign-in's state only (NS-360), never its bytes.
      readGoogleGrantStatus(db, candidateId),
      readScoringInputs(db, candidateId),
    ]);
    const google = !grant.connected ? "not_connected" : grant.broken ? "broken" : "connected";
    const health = systemHealth({ breakers, switches, watches, workers, google, scoring });
    // Counts and the overall status only: subsystem names stay out of spans.
    span.setAttributes({
      "northstar.health.overall": health.overall,
      "northstar.health.subsystems": health.subsystems.length,
      "northstar.health.unhealthy": health.subsystems.filter((s) => s.health !== "healthy").length,
    });
    return health;
  });
}

// Whether scoring has what it needs (NS-379): a current resume import (the same rule as
// readScoringProfile) and any saved search preferences (readPreferences' rule). Yes or no only.
async function readScoringInputs(
  db: Db,
  candidateId: CandidateId,
): Promise<{ resume: boolean; preferences: boolean }> {
  const [resume, preferences] = await Promise.all([
    db
      .select({ id: profileSource.id })
      .from(profileSource)
      .where(
        and(
          eq(profileSource.candidateId, candidateId),
          eq(profileSource.kind, "resume"),
          isNull(profileSource.supersededAt),
        ),
      )
      .limit(1),
    db
      .select({ id: searchPreference.id })
      .from(searchPreference)
      .where(eq(searchPreference.candidateId, candidateId))
      .limit(1),
  ]);
  return { resume: resume.length > 0, preferences: preferences.length > 0 };
}
