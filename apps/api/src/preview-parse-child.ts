// Only the reader, not the whole profile package: the process that reads untrusted bytes loads
// nothing it doesn't need, and starts quickly inside its 5-second clock.
import { previewFileText } from "@northstar/profile/preview-text";

// The parse process for the public preview (NS-540, ADR-0086 item 3). preview-parse.ts starts it
// under `prlimit` with an empty environment: it reads one stranger's file from stdin, writes its
// text or a refusal to stdout as JSON, and exits. It writes nothing else: no file, no log.

const kind = process.argv[2];
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const answer =
  kind === "pdf" || kind === "docx"
    ? await previewFileText(kind, new Uint8Array(Buffer.concat(chunks)))
    : { ok: false };
process.stdout.write(JSON.stringify(answer));
