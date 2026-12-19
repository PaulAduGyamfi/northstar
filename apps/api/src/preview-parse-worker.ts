import { parentPort, workerData } from "node:worker_threads";
// Only the reader, not the whole profile package: the thread that reads untrusted bytes loads
// nothing it doesn't need, and starts quickly inside its 5-second clock.
import { previewFileText } from "@northstar/profile/preview-text";

// The parse worker's own thread (NS-540, ADR-0086 item 3): it reads one stranger's file and
// answers with its text or a refusal, then preview-parse.ts terminates it. It writes nothing:
// no file, no log, no database. Started only by preview-parse.ts, with its memory limit.

const { kind, bytes } = workerData as { kind: "pdf" | "docx"; bytes: Uint8Array };
parentPort?.postMessage(await previewFileText(kind, bytes));
