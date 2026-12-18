import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// A loopback port bound and then closed, for a test browser's proxy (NS-491): nothing listens
// there, so the browser's own requests that no page handles go nowhere, never through the
// environment's proxy to the network. The shared guard refuses a launch without one. The same
// file is in the other apps' src/test/ (worker, web, extension; they share no test helpers):
// change all three.
export async function deadProxy(): Promise<string> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}
