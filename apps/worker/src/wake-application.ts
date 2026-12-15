import type { PipelineWork } from "@northstar/db";
import {
  connectDb,
  loadDbConfig,
  readPipelineWork,
  readWorkerHeartbeats,
  soleCandidate,
} from "@northstar/db";
import { type CandidateId, WORKER_STALE_SECONDS } from "@northstar/domain";
import { Client, Connection } from "@temporalio/client";
import { startJobPipeline, type TemporalPort, temporalPort } from "./client.js";

export async function startQueuedApplication(
  work: PipelineWork,
  port: TemporalPort,
  candidateId: CandidateId,
  applicationId: string,
  today: string,
): Promise<boolean> {
  const item = work.toPrepare.find((row) => row.applicationId === applicationId);
  if (!item) return false;
  const started = await startJobPipeline(
    port,
    { candidateId, applicationId },
    {
      restartClosed: true,
      round: item.rounds,
      day: today,
      ...(item.resumeKey ? { resumeKey: item.resumeKey } : {}),
    },
  );
  return started.ok;
}

export function pipelineReady(
  heartbeats: { queue: string; enabled: boolean; secondsSinceSeen: number }[],
): boolean {
  return heartbeats.some(
    (w) => w.queue === "pipeline" && w.enabled && w.secondsSinceSeen <= WORKER_STALE_SECONDS,
  );
}

// A single signed-in handoff retry can start its queued application now. The normal starter
// remains the durable fallback if Temporal is down; both use the same round and resume key.
export async function wakeApplication(
  applicationId: string,
  env: Record<string, string | undefined>,
): Promise<boolean> {
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    const candidateId = await soleCandidate(db);
    if (!pipelineReady(await readWorkerHeartbeats(db, candidateId))) return false;
    const work = await readPipelineWork(db, candidateId, applicationId);
    if (!work.toPrepare.some((row) => row.applicationId === applicationId)) return false;
    const address = env.TEMPORAL_ADDRESS || "127.0.0.1:7233";
    const namespace = env.TEMPORAL_NAMESPACE || "default";
    const connection = await Connection.connect({ address, connectTimeout: "3 seconds" });
    try {
      const client = new Client({ connection, namespace });
      // Keep the connection open through request encoding and the start RPC. Returning
      // the promise directly would run the finally block before Temporal answers.
      return await startQueuedApplication(
        work,
        temporalPort(client),
        candidateId,
        applicationId,
        new Date().toISOString().slice(0, 10),
      );
    } finally {
      await connection.close();
    }
  } finally {
    await close();
  }
}
