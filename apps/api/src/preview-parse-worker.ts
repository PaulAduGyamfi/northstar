import { parentPort, workerData } from "node:worker_threads";
import { previewFileText } from "@northstar/profile";

// The parse worker's own thread (NS-540, ADR-0086 item 3): it reads one stranger's file and
// answers with its text or a refusal, then preview-parse.ts terminates it. It writes nothing:
// no file, no log, no database. Started only by preview-parse.ts, with its memory limit.

const { kind, bytes } = workerData as { kind: "pdf" | "docx"; bytes: Uint8Array };
parentPort?.postMessage(await previewFileText(kind, bytes));
